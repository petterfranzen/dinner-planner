import { outPicture } from "../plate/render";

/** Eating out: a finished plate. */
export const OutArt = () => (
  <span className="art" data-ground="lilac" aria-hidden="true">
    <span className="wash" data-stroke="2" />
    <img className="plate" src={outPicture()} alt="" draggable={false} />
  </span>
);
