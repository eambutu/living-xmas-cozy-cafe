import { formatIdeaAge, type RecentIdea } from "./ideas";

export function IdeaByline({ idea, age }: { idea: RecentIdea; age: number }) {
  return (
    <>
      Change requested by <strong className="font-semibold"><bdi>{idea.by}</bdi></strong>, {formatIdeaAge(age)}
      {" · "}<strong aria-live="polite" className="whitespace-nowrap">{idea.status === "intake" ? "Intake" : idea.status}</strong>
    </>
  );
}
