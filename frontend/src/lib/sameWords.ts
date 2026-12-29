/**
 * Foods whose Swedish and English names always mean the same thing in a kitchen.
 * Each line is one food: Swedish = English, the usual word first.
 *
 * It is short on purpose. A food that is missing only gives two rows on the
 * shopping list, but a wrong pair hides something that has to be bought. So these are
 * left out: "paprika" (a vegetable in Swedish, a spice in English), "peppar" and
 * "pepper", "grädde" and "cream", "jäst" and "yeast" (fresh or dry), "kummin"
 * (often written for cumin).
 */
const FOODS = `
ägg = egg, eggs
mjölk = milk
smör = butter
ost = cheese
riven ost = grated cheese
vispgrädde = whipping cream
gräddfil = soured cream, sour cream
crème fraiche, creme fraiche = crème fraîche
färskost = cream cheese
yoghurt = yogurt
bröd = bread
ströbröd = breadcrumbs
mjöl = flour
vetemjöl = plain flour, all-purpose flour
socker = sugar
strösocker = granulated sugar
farinsocker = brown sugar
florsocker = icing sugar, powdered sugar
bakpulver = baking powder
bikarbonat = bicarbonate of soda, baking soda
havregryn = rolled oats, porridge oats
honung = honey
senap = mustard
lingonsylt = lingonberry jam
ris = rice
röda linser = red lentils
kikärter, kikärtor = chickpeas
kidneybönor = kidney beans
svarta bönor = black beans
frysta ärtor, frysta ärter = frozen peas
krossade tomater = chopped tomatoes, crushed tomatoes
tomatpuré = tomato purée, tomato puree, tomato paste
kokosmjölk = coconut milk
grön currypasta = green curry paste
röd currypasta = red curry paste
fisksås = fish sauce
sojasås, soja = soy sauce
olja = oil
olivolja = olive oil
rapsolja = rapeseed oil
sesamolja = sesame oil
sesamfrön = sesame seeds
svartpeppar = black pepper
vitpeppar = white pepper
paprikapulver = paprika powder
gurkmeja = turmeric
kanel = cinnamon
spiskummin = cumin
mald spiskummin = ground cumin
mald koriander = ground coriander
torkad oregano = dried oregano
torkad timjan = dried thyme
torkad basilika = dried basil
lagerblad = bay leaf, bay leaves
lök, lökar = onion, onions
gul lök, gula lökar = yellow onion, yellow onions
rödlök, rödlökar = red onion, red onions
salladslök, salladslökar = spring onion, spring onions, scallions
purjolök, purjolökar = leek, leeks
vitlök = garlic
vitlöksklyfta, vitlöksklyftor = garlic clove, garlic cloves
morot, morötter = carrot, carrots
potatis, potatisar = potato, potatoes
sötpotatis, sötpotatisar = sweet potato, sweet potatoes
tomat, tomater = tomato, tomatoes
körsbärstomater = cherry tomatoes
gurka, gurkor = cucumber, cucumbers
röd paprika, röda paprikor = red bell pepper, red bell peppers
gul paprika, gula paprikor = yellow bell pepper, yellow bell peppers
grön paprika, gröna paprikor = green bell pepper, green bell peppers
aubergine, auberginer = aubergines, eggplant, eggplants
zucchini = courgette, courgettes
avokado, avokador = avocado, avocados
blomkål = cauliflower
vitkål = white cabbage
rödkål = red cabbage
spenat = spinach
haricots verts = green beans
sparris = asparagus
svamp = mushrooms
ingefära = ginger
kaffe = coffee
citron, citroner = lemon, lemons
äpple, äpplen = apple, apples
banan, bananer = banana, bananas
blåbär = blueberries
jordgubbar = strawberries
hallon = raspberries
persilja = parsley
basilika = basil
timjan = thyme
rosmarin = rosemary
gräslök = chives
mynta = mint
koriander = coriander, cilantro
färsk koriander = fresh coriander, fresh cilantro
lax = salmon
laxfilé, laxfiléer = salmon fillet, salmon fillets
torsk = cod
torskfilé, torskfiléer = cod fillet, cod fillets
räkor = prawns, shrimp, shrimps
fisk = fish
kyckling = chicken
kycklingfilé, kycklingfiléer = chicken breast, chicken breasts, chicken breast fillets
nötkött = beef
nötfärs = minced beef, beef mince, ground beef
fläskfilé = pork tenderloin
`;

const GROUPS = FOODS.trim().split("\n").map((line) => line.split(/\s*[,=]\s*/));
const GROUP = new Map(GROUPS.flatMap((words) => words.map((word) => [word, words] as const)));

/** Endings that only make a word plural. Not "-er", which also makes a mixer of a mix, nor "-s" after an s: "glas" is not "glass". */
const isPlural = (one: string, many: string) =>
  one.length > 2 &&
  (many === `${one}ar` || (/[^s]$/.test(one) && many === `${one}s`) || (/(?:x|ch|sh|o)$/.test(one) && many === `${one}es`) || (/[ae]$/.test(one) && many === one.slice(0, -1) + (one.endsWith("a") ? "or" : "ar")));

/** Whether two names someone wrote are surely the same thing: in capitals or not, one or several, in Swedish or English. */
export function isSameThing(a: string, b: string): boolean {
  const [one, other] = [a, b].map((name) => oneName(name.toLowerCase().replace(/\s+/g, " ").trim()));
  return one === other || isPlural(one, other) || isPlural(other, one);
}

/** All the names of a food in both languages, or only the one given. It takes a name as `stem` leaves it. */
export const allNames = (name: string): string[] => GROUP.get(name) ?? [name];

/** One name for the food, whichever language it was written in. */
export const oneName = (name: string): string => allNames(name)[0];

/** The last word is another food: milk at home is not coconut milk. */
export const NOT_ITS_LAST_WORD = /^(?:coconut milk|sour(?:ed)? cream|ice cream|cream cheese|(?:peanut|almond) butter|sweet potato(?:es)?|spring onions?|(?:red|yellow|green) bell peppers?|bell peppers?|(?:minced|ground) beef|garlic cloves?)$/;
