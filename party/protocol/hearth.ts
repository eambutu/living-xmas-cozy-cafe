import type { Hearth } from "../hearth";

export type HearthClientMessage = { type: "stoke" };

export type HearthServerMessage = {
  type: "hearth_stoked";
  senderId?: string;
  byYou?: boolean;
  hearth: Hearth;
};
