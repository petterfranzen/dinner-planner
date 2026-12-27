// A recipe, then a picture's bytes (with newlines among them) if they are asked for.
process.stdout.write(`\n${JSON.stringify({ recipe: { title: "Soppa" } })}\n`);
if (process.argv[3] === "picture") process.stdout.write(Buffer.from([255, 216, 255, 10, 0, 10]));
