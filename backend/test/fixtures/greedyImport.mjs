// Stands in for a page that makes the import run out of memory inside
// JSON.parse, which aborts the process it runs in.
JSON.parse(`[${"{},".repeat(6_000_000)}{}]`);
