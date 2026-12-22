// Stands in for a page that makes the parser run out of memory inside
// JSON.parse, which aborts the process it runs in.
JSON.parse(`[${"{},".repeat(6_000_000)}{}]`);
