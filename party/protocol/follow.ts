export type FollowWorldRequest = {
  type: "follow";
  targetId: string | null;
};

export type FollowWorldEvent = {
  type: "follower";
  followerId: string;
  followerName: string;
  active: boolean;
};
