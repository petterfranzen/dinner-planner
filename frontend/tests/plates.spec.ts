import { expect, test } from "@playwright/test";
import { looseFrom, plateFor } from "../src/plate/render";

test("a dish always gets the same plate, and names can't break out of the drawing", () => {
  const dish = { title: "Soppa", foods: ["morot", "potatis"] };
  const once = plateFor(dish);
  for (let i = 0; i < 401; i++) plateFor({ title: `Dish ${i}`, foods: [] }); // more than are kept
  expect(plateFor(dish)).toEqual(once);
  const hostile = plateFor({ title: "<script>alert(1)</script>", foods: ['"><img src=x onerror=alert(1)>'] });
  expect(decodeURIComponent(hostile.src)).not.toMatch(/<script|onerror/);
});

test("a dish nothing is known about gets its initial", () => {
  expect(plateFor({ title: "Överraskning", foods: ["något"] }).initial).toBe("Ö");
});

test("raw ingredients are found in Swedish and English names", () => {
  expect(looseFrom(["gul lök", "chopped tomatoes", "salt"])).toEqual(["onion", "tomato"]);
});
