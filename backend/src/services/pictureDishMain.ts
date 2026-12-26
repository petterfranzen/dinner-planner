import { buffer } from "node:stream/consumers";
import { drawDish } from "./pictureDish.js";

// The process pictureProcess.ts starts for a dish picture: on stdin a line of JSON
// with the crop, or null, and then the photo; on stdout the finished file.
const input = await buffer(process.stdin);
const lineEnd = input.indexOf("\n");
process.stdout.write(await drawDish(input.subarray(lineEnd + 1), JSON.parse(input.toString("utf8", 0, lineEnd))));
