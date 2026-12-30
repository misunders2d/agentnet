// Device-local composer snapshots. Shared by skins, with each draft codec in
// its own scope. No transport, upload IDs, file paths or object URLs here.
// Index the small list entries separately so opening a chat's list never
// reads attachment bytes. Both records commit (or abort) together.
function openDB() {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open("agentnet.stashes", 1);
    request.onupgradeneeded = () => {
      const db = request.result;
      db.createObjectStore("entries", {keyPath:["scope","id"]}).createIndex("scope", "scope");
      db.createObjectStore("files");
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

// A native picker File may still refer to a temporary file. Copy its bytes
// before the transaction, in bounded reads even for a large video. Blob parts
// can be spooled to disk by the web view, unlike one large JS byte array.
async function copyFile(file, check) {
  const parts = [], chunk = 2 ** 20;
  for (let start = 0; start < file.size; start += chunk) {
    check();
    parts.push(new Blob([await file.slice(start, start + chunk).arrayBuffer()]));
  }
  const bytes = new Blob(parts, {type:file.type});
  if (!bytes.size || bytes.size !== file.size) throw Error("Could not copy the entire attachment.");
  return {name:file.name, lastModified:file.lastModified, size:file.size, bytes};
}

export function stashShelf(scope, current) {
  function check() {
    if (!scope || !current()) throw Error("The chat or workspace changed. Reopen the stash list.");
  }
  async function transaction(write, run) {
    check();
    const db = await openDB();
    try {
      check();
      return await new Promise((resolve, reject) => {
        const tx = db.transaction(["entries","files"], write ? "readwrite" : "readonly", {durability:"strict"});
        tx.onabort = () => reject(tx.error || Error("Stash storage unavailable."));
        try {
          const done = run(tx.objectStore("entries"), tx.objectStore("files"));
          tx.oncomplete = () => {
            try { check(); resolve(done()); } catch (error) { reject(error); }
          };
        } catch (error) { tx.abort(); reject(error); }
      });
    } finally { db.close(); }
  }
  return {
    async add(data, files) {
      check();
      const id = crypto.randomUUID(), at = Date.now(), snapshot = structuredClone(data);
      const copies = [];
      for (const file of files) copies.push(await copyFile(file, check));
      return transaction(true, (entries, attachments) => {
        entries.add({scope, id, at, data:snapshot, names:copies.map(f => f.name)});
        attachments.add(copies, [scope,id]);
        return () => id;
      });
    },
    list() {
      return transaction(false, entries => {
        const rows = entries.index("scope").getAll(scope);
        return () => rows.result.sort((a,b) => b.at - a.at);
      });
    },
    read(id) {
      return transaction(false, (entries, attachments) => {
        const entry = entries.get([scope,id]), copies = attachments.get([scope,id]);
        return () => {
          const row = entry.result, parts = copies.result;
          if (!row || !parts || parts.length !== row.names.length) throw Error("Stash unavailable.");
          const files = parts.map(({name, lastModified, size, bytes}, i) => {
            if (row.names[i] !== name || !size || size !== bytes.size) throw Error("Attachment unavailable.");
            return new File([bytes], name, {type:bytes.type, lastModified});
          });
          return {...row, files};
        };
      });
    },
    remove(id) {
      return transaction(true, (entries, attachments) => {
        entries.delete([scope,id]);
        attachments.delete([scope,id]);
        return () => undefined;
      });
    },
  };
}
