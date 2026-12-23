import { parseLine } from "./lib/ingredients";

/**
 * Six starter recipes, written for this app and not copied from anywhere.
 * A tap adds one to the person's own recipes; after that it is theirs.
 */
export interface StarterRecipe {
  title: string;
  servings: number;
  ingredients: string[];
  steps: string[];
}

export const STARTERS: StarterRecipe[] = [
  {
    title: "Ugnslax med dill och citronpotatis",
    servings: 4,
    ingredients: [
      "600 g laxfilé",
      "900 g potatis",
      "1 citron",
      "1 knippe dill",
      "2 dl crème fraiche",
      "2 msk olivolja",
      "200 g haricots verts",
      "salt",
    ],
    steps: [
      "Sätt ugnen på 200 grader. Skär potatisen i klyftor, vänd dem i olivolja och salt och rosta i 20 minuter.",
      "Skär citronen i skivor. Lägg laxen mellan potatisklyftorna, salta och täck med citronskivor.",
      "Sätt in plåten igen i 12 minuter, tills laxen precis går att dela med en gaffel.",
      "Koka haricots verts i saltat vatten i 4 minuter. Hacka dillen och rör ner hälften i crème fraichen.",
      "Strö resten av dillen över laxen och servera med den kalla såsen.",
    ],
  },
  {
    title: "Köttbullar med potatismos och lingon",
    servings: 4,
    ingredients: [
      "500 g blandfärs",
      "1 gul lök",
      "0,5 dl ströbröd",
      "1 ägg",
      "2 dl mjölk",
      "1 kg potatis",
      "50 g smör",
      "1 dl lingonsylt",
      "1 gurka",
    ],
    steps: [
      "Skala potatisen, dela den i bitar och koka mjuk i saltat vatten i 20 minuter.",
      "Rör ihop ströbröd och hälften av mjölken i en bunke och låt svälla i 5 minuter. Riv löken.",
      "Blanda färsen med lök, ägg, salt och peppar. Rulla till små bollar med blöta händer.",
      "Stek köttbullarna i hälften av smöret på medelvärme i 8 minuter. Skaka pannan ofta.",
      "Mosa potatisen med resten av smöret och mjölken. Servera med lingonsylt och skivad gurka.",
    ],
  },
  {
    title: "Röd linssoppa med kokos",
    servings: 4,
    ingredients: [
      "3 dl röda linser",
      "1 gul lök",
      "2 klyftor vitlök",
      "1 msk röd currypasta",
      "4 dl kokosmjölk",
      "1 burk krossade tomater",
      "6 dl vatten",
      "1 lime",
      "1 knippe koriander",
    ],
    steps: [
      "Hacka löken och vitlöken och fräs dem mjuka i lite olja i 5 minuter.",
      "Rör ner currypastan och låt den fräsa med i 1 minut.",
      "Häll i linser, tomater, kokosmjölk och vatten. Låt sjuda under lock i 15 minuter.",
      "Smaka av med limesaft och salt. Toppa med koriander.",
    ],
  },
  {
    title: "Pasta med rostade tomater och basilika",
    servings: 4,
    ingredients: [
      "400 g spaghetti",
      "500 g körsbärstomater",
      "3 klyftor vitlök",
      "4 msk olivolja",
      "1 kruka basilika",
      "80 g parmesan",
      "salt",
    ],
    steps: [
      "Sätt ugnen på 220 grader. Lägg tomater och hel vitlök i en form, ringla över olivoljan och salta.",
      "Rosta i 25 minuter, tills tomaterna spricker och får färg i kanterna.",
      "Koka spaghettin när det är 10 minuter kvar. Spara en kopp av kokvattnet.",
      "Mosa vitlöken i formen, vänd ner pastan och späd med kokvatten till en blank sås.",
      "Riv över parmesan, riv sönder basilikan och servera direkt.",
    ],
  },
  {
    title: "Tacos med svarta bönor och lime",
    servings: 4,
    ingredients: [
      "8 små tortillabröd",
      "2 burkar svarta bönor",
      "1 rödlök",
      "2 tsk spiskummin",
      "2 avokado",
      "2 tomater",
      "1 lime",
      "1 dl gräddfil",
    ],
    steps: [
      "Skiva rödlöken tunt, pressa över halva limen, salta och ställ åt sidan.",
      "Skölj bönorna. Fräs spiskummin i olja i 1 minut, rör ner bönorna och värm i 5 minuter. Mosa en tredjedel.",
      "Skär tomater och avokado i bitar och blanda med resten av limesaften.",
      "Rosta bröden i en torr panna, 30 sekunder per sida, och fyll dem vid bordet.",
    ],
  },
  {
    title: "Pannkakor med bär",
    servings: 4,
    ingredients: ["2,5 dl vetemjöl", "6 dl mjölk", "3 ägg", "0,5 tsk salt", "3 msk smör", "2 dl blåbär", "1 dl grädde"],
    steps: [
      "Vispa mjöl och salt med hälften av mjölken till en slät smet. Vispa i resten av mjölken och äggen.",
      "Låt smeten vila i 10 minuter medan du smälter smöret i pannan.",
      "Häll smöret i smeten. Stek tunna pannkakor på medelhög värme, ungefär 1 minut per sida.",
      "Vispa grädden och servera med bären.",
    ],
  },
];

export const starterPayload = (starter: StarterRecipe) => ({
  title: starter.title,
  servings: starter.servings,
  instructions: starter.steps.join("\n"),
  ingredients: starter.ingredients.map(parseLine),
});
