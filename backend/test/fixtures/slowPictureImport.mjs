// A recipe, then half a picture and nothing more.
process.stdout.write(`\n${JSON.stringify({ recipe: { title: "Soppa" } })}\n`);
process.stdout.write(Buffer.from([255, 216, 255]));
setInterval(() => {}, 1000);
