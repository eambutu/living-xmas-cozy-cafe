export const activities = ["laptop", "phone", "book", "journal"] as const;
export type Activity = typeof activities[number];

export function isActivity(value: unknown): value is Activity {
  return activities.some((activity) => activity === value);
}

export type ActivitiesClientMessage = {
  type: "set_activity";
  activity: Activity | null;
  seatId: string;
};
