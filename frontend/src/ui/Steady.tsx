import { Component } from "react";

type Place = { row: Element; top: number; left: number };

/**
 * Keeps what is on the screen where it is when rows come or go, as when someone else
 * changes the plan. The row last touched stays put, or else the topmost one in sight.
 * Browsers that do this themselves are told not to (`overflow-anchor`), so it isn't done twice.
 */
export class Steady extends Component<{ rows: string }> {
  touched: Element | null = null;

  touch = (event: Event) => {
    this.touched = (event.target as Element).closest(this.props.rows) ?? this.touched;
  };

  componentDidMount() {
    document.addEventListener("pointerdown", this.touch);
  }

  componentWillUnmount() {
    document.removeEventListener("pointerdown", this.touch);
  }

  getSnapshotBeforeUpdate(): Place[] {
    const seen: Place[] = [];
    for (const row of document.querySelectorAll(this.props.rows)) {
      const { top, bottom, left } = row.getBoundingClientRect();
      if (bottom > 0 && top < innerHeight) seen.push({ row, top, left });
    }
    const first = (place: Place) => (place.row === this.touched ? -Infinity : place.top);
    return seen.sort((a, b) => first(a) - first(b));
  }

  componentDidUpdate(_props: unknown, _state: unknown, before: Place[]) {
    // A row that went to the basket is a new element there, and one can go to the next column.
    const still = before.find(({ row, left }) => row.isConnected && row.getBoundingClientRect().left === left);
    const moved = still ? still.row.getBoundingClientRect().top - still.top : 0;
    if (Math.abs(moved) >= 1) scrollBy({ top: moved, behavior: "instant" });
  }

  render() {
    return null;
  }
}
