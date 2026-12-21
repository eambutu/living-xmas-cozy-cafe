import type { Hearth } from "../hearth";

export type HearthClientMessage = { type: "stoke" };

export type HearthServerMessage = {
  type: "hearth_stoked";
  byYou?: boolean;
  hearth: Hearth;
};
