import { Component } from "react";

/**
 * Keeps what is on the screen where it is when rows come or go above it, as when
 * someone else changes the plan. The row nearest the middle stays put. Browsers
 * that do this themselves are told not to (`overflow-anchor`), so it isn't done twice.
 */
export class Steady extends Component<{ rows: string }> {
  getSnapshotBeforeUpdate() {
    const middle = innerHeight / 2;
    return [...document.querySelectorAll(this.props.rows)]
      .map((row) => ({ row, top: row.getBoundingClientRect().top, left: row.getBoundingClientRect().left }))
      .filter(({ top }) => top > 0 && top < innerHeight)
      .sort((a, b) => Math.abs(a.top - middle) - Math.abs(b.top - middle));
  }

  componentDidUpdate(_props: unknown, _state: unknown, before: { row: Element; top: number; left: number }[]) {
    // A row that went to the basket is a new element there, and one can go to the next column.
    const still = before.find(({ row, left }) => row.isConnected && row.getBoundingClientRect().left === left);
    const moved = still ? still.row.getBoundingClientRect().top - still.top : 0;
    if (Math.abs(moved) >= 1) scrollBy({ top: moved, behavior: "instant" });
  }

  render() {
    return null;
  }
}
