/**
 * A made-up, planned week shown on the signed-out page. Presentational only:
 * it is a picture of the app's week grid, marked as one image for screen
 * readers, and reflows to a narrow grid so the recipe names stay readable on
 * a phone.
 */
const DAYS: { dow: string; date: string; meal: string; servings: string }[] = [
  { dow: "Mon", date: "12", meal: "Pasta bolognese", servings: "4 servings" },
  { dow: "Tue", date: "13", meal: "Sheet-pan salmon", servings: "2 servings" },
  { dow: "Wed", date: "14", meal: "Chickpea curry", servings: "4 servings" },
  { dow: "Thu", date: "15", meal: "Leftovers", servings: "—" },
  { dow: "Fri", date: "16", meal: "Tacos night", servings: "6 servings" },
  { dow: "Sat", date: "17", meal: "Mushroom risotto", servings: "3 servings" },
  { dow: "Sun", date: "18", meal: "Roast chicken", servings: "5 servings" },
];

export function PlannedWeekPreview() {
  return (
    <div
      className="week-preview"
      role="img"
      aria-label="Example: a week of dinners planned in Dinner Planner, with a shopping list built from the recipes."
    >
      <div className="wp-head">
        <span className="wp-title">This week</span>
        <span className="wp-range">12 – 18 Aug</span>
      </div>
      <div className="wp-grid">
        {DAYS.map((day) => (
          <div className="wp-day" key={day.dow}>
            <span className="wp-dow">
              {day.dow} <span className="wp-date">{day.date}</span>
            </span>
            <span className="wp-meal">{day.meal}</span>
            <span className="wp-serv">{day.servings}</span>
          </div>
        ))}
      </div>
      <div className="wp-shopping">
        <span className="wp-shop-label">Shopping</span>
        Tomatoes · pasta · salmon · chickpeas · coconut milk · tortillas · chicken · onion …
      </div>
    </div>
  );
}
