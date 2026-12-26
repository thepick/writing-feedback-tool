// Authoritative portfolio data lives outside the optional wft-cache database.
// A generation becomes visible only after a verified copy and an external receipt.
class PortfolioStore {
    constructor(db) {
        this.db = db;
        db.onversionchange = () => db.close();
    }
    static open(scope, create = false) {
        return new Promise((resolve,reject) => {
            const request = indexedDB.open('wft-reports-v1:' + scope, 1);
            request.onupgradeneeded = () => {
                if (!create) { request.transaction.abort(); return; }
                for (const key of ['control','papers','attachments','recovery']) request.result.createObjectStore(key);
            };
            request.onblocked = () => reject(Error('Close other portfolio tabs first.'));
            request.onerror = () => reject(request.error || Error('Portfolio storage is unavailable.'));
            request.onsuccess = () => resolve(new PortfolioStore(request.result));
        });
    }
    close() { this.db.close(); }

    // Queue IndexedDB operations only. Never wait on the network inside a transaction.
    async transaction(mode, run) {
        const tx = this.db.transaction(['control','papers','attachments','recovery'],mode);
        const finished = new Promise((resolve,reject) => {
            tx.oncomplete = resolve;
            tx.onabort = () => reject(tx.error || Error('Portfolio transaction interrupted.'));
        });
        const read = (table,key) => new Promise((resolve,reject) => {
            const req = tx.objectStore(table).get(key);
            req.onsuccess = () => resolve(req.result);
            req.onerror = () => reject(req.error);
        });
        try {
            const value = await run({
                read,
                put:(table,key,data)=>tx.objectStore(table).put(data,key),
                drop:(table,key)=>tx.objectStore(table).delete(key)
            });
            await finished;
            return value;
        } catch (e) {
            try { tx.abort(); } catch {}
            await finished.catch(()=>{});
            throw e;
        }
    }

    static validate(name, student) {
        if (!name || !isWftPortfolioStudentKey(name) || !student?.studentId || !Array.isArray(student.sessions))
            throw Error('Missing portfolio owner. Review the recovery copy.');
        const seen = new Set();
        for (const row of student.sessions) {
            if (typeof row.id!=='string' || !row.id || row.studentId !== student.studentId || seen.has(row.id)) throw Error('Ambiguous report identity.');
            seen.add(row.id);
        }
    }

    // Remove obsolete keys first so a rename does not delete the incoming owner's rows.
    static update(tx,head,students,only) {
        const directory = new Map(head.directory);
        for (const [name,next] of Object.entries(students)) {
            const old = directory.get(name);
            if (next) {
                PortfolioStore.validate(name,next);
                if (old && old.info.studentId !== next.studentId) throw Error('Student ownership changed.');
            }
            if (!old) continue;
            directory.delete(name);
            const keep = new Set(next?.sessions.map(s=>s.id));
            for (const id of old.ids) if (!keep.has(id)) {
                const key = [head.generation,old.info.studentId,id];
                tx.drop('papers',key);
                tx.drop('attachments',key);
            }
        }
        const owners = new Set([...directory.values()].map(x=>x.info.studentId));
        for (const [name,student] of Object.entries(students)) {
            if (!student) continue;
            const {sessions,...info} = student;
            if (owners.has(info.studentId)) throw Error('A student ID appears twice.');
            owners.add(info.studentId);
            const ids = [];
            for (const row of sessions) {
                const key = [head.generation,info.studentId,row.id];
                ids.push(row.id);
                if (only && (name!==only.name || row.id!==only.id)) continue;
                // Store original field order for exact legacy object round trips.
                const fields = Object.keys(row);
                const body = {...row}, media = {};
                for (const field of ['images','notebookPrintHtml','imageDataUrl','originalImageDataUrl']) {
                    if (Object.hasOwn(body,field)) { media[field] = body[field]; delete body[field]; }
                }
                tx.put('papers',key,{fields,body});
                tx.put('attachments',key,media);
            }
            directory.set(name,{info,ids});
        }
        head.directory = [...directory];
    }

    async prepare(portfolio,values,fingerprint,extras={}) {
        const generation = crypto.randomUUID();
        await this.transaction('readwrite',async tx=>{
            if (await tx.read('control','active')) throw Error('An active portfolio already exists.');
            // A previous attempt may have stopped before writing a receipt.
            // Only discard inactive staging data, never an activated generation.
            const previous = await tx.read('control','staging');
            if (previous) {
                const prior = await tx.read('control',previous);
                for (const [,entry] of prior.directory) for (const id of entry.ids) {
                    const key=[previous,entry.info.studentId,id];
                    tx.drop('papers',key);
                    tx.drop('attachments',key);
                }
                tx.drop('control',previous);
                tx.drop('recovery',previous);
            }
            tx.put('control','staging',generation);
            const head = {generation,revision:0,values,directory:[],fingerprint};
            PortfolioStore.update(tx,head,portfolio);
            tx.put('control',generation,head);
            tx.put('recovery',generation,extras);
        });
        return generation;
    }
    async activate(id,check=()=>{}) {
        await this.transaction('readwrite',async tx=>{
            const active = await tx.read('control','active');
            if ((active && active !== id) || !(await tx.read('control',id))) throw Error('Wrong portfolio generation.');
            check();
            tx.drop('control','staging');
            tx.put('control','active',id);
        });
    }
    static async head(tx,id,revision) {
        const active = await tx.read('control','active');
        if (!active || (id && active !== id)) throw Error('Expected portfolio is missing. Recovery required.');
        const head = await tx.read('control',active);
        if (!head || head.generation !== active || (revision != null && revision !== head.revision))
            throw Error('Portfolio revision changed. Keep both copies and reload.');
        return head;
    }
    static async student(tx,head,entry) {
        const sessions = await Promise.all(entry.ids.map(async id=>{
            const key = [head.generation,entry.info.studentId,id];
            const [row,media] = await Promise.all([tx.read('papers',key),tx.read('attachments',key)]);
            if (!row || !media || row.body.id !== id || row.body.studentId !== key[1] ||
                row.fields.some(k=>!Object.hasOwn(row.body,k) && !Object.hasOwn(media,k)))
                throw Error('A report or attachment is missing. Restore a verified backup.');
            const merged = {...row.body,...media};
            return Object.fromEntries(row.fields.map(k=>[k,merged[k]]));
        }));
        return {...entry.info,sessions};
    }
    history(id,revision,name) {
        return this.transaction('readonly',async tx=>{
            const head = await PortfolioStore.head(tx,id,revision);
            const entry = new Map(head.directory).get(name);
            return entry ? PortfolioStore.student(tx,head,entry) : null;
        });
    }
    read(inactive) {
        return this.transaction('readonly',async tx=>{
            const head = inactive ? await tx.read('control',inactive) : await PortfolioStore.head(tx);
            if (!head || !Array.isArray(head.directory)) throw Error('Incomplete portfolio index.');
            const portfolio = Object.fromEntries(await Promise.all(head.directory.map(async ([name,entry])=>{
                const student = await PortfolioStore.student(tx,head,entry);
                PortfolioStore.validate(name,student);
                return [name,student];
            })));
            const extras=await tx.read('recovery',head.generation);
            if (!extras) throw Error('Missing sync and recovery history.');
            return {...head,portfolio,extras};
        });
    }
    write(id,revision,change,check=()=>{}) {
        return this.transaction('readwrite',async tx=>{
            const head = await PortfolioStore.head(tx,id,revision);
            if (change.students) PortfolioStore.update(tx,head,change.students,change.only);
            for (const [key,value] of Object.entries(change.values || {})) {
                if (value===null) delete head.values[key]; else head.values[key]=value;
            }
            if (change.extras) tx.put('recovery',id,change.extras);
            head.revision++;
            if (change.operation) head.operation=change.operation;
            tx.put('control',id,head);
            check();
            return head.revision;
        });
    }
}
