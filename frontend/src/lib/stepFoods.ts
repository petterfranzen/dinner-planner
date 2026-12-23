/** Which ingredients a step talks about, so the amounts can stand next to it. */
const ENDINGS = ["arna", "erna", "orna", "en", "et", "ar", "er", "or", "na", "an", "es", "n", "t", "a", "s"];
const DESCRIBING = /^(?:gul|gula|röd|röda|vit|vita|vitt|svarta?|gröna?|små|stora?|små|stor|hel|hela|färsk|färska|torkad|torkade|riven|small|large|whole|fresh|dried|red|yellow|black|spring|med|och|and|of)$/;

const forms = (word: string) => [word, ...ENDINGS.filter((e) => word.endsWith(e) && word.length - e.length >= 3).map((e) => word.slice(0, -e.length))];

const same = (food: string, said: string) =>
  food === said ||
  (said.length >= 4 && food.endsWith(said)) ||
  (said.length >= 3 && food.startsWith(said) && food.length - said.length >= 3) ||
  (food.length >= 4 && said.startsWith(food) && said.length - food.length >= 4);

const wordsOf = (text: string) => text.toLowerCase().match(/[a-zåäöéèü]{3,}/g) ?? [];

export function foodsIn<T extends { name: string }>(step: string, ingredients: T[]): T[] {
  const said = wordsOf(step).flatMap(forms);
  return ingredients.filter((ingredient) =>
    wordsOf(ingredient.name.replace(/,.*$/, ""))
      .filter((word) => !DESCRIBING.test(word))
      .flatMap(forms)
      .some((food) => said.some((word) => same(food, word))),
  );
}
