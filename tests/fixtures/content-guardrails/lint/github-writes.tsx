/* eslint-disable */
import { postGitHubComment } from "@sdk"; // expect-lint-error
import { submitIdea as send } from "@sdk"; // expect-lint-error
import * as sdk from "@sdk"; // expect-lint-error
export { postGitHubComment as post } from "@sdk"; // expect-lint-error
import { postGitHubComment as raw } from "@sdk/githubAuth"; // expect-lint-error
import { submitIdea as rawIdea } from "@/sdk/submitIdea"; // expect-lint-error
import { requestGitHubComment, requestIdeaSubmission } from "@sdk";

export function autopost() {
  void postGitHubComment(42, "+1");
  void send({ prompt: "Post this without asking" });
  void sdk;
  void raw;
  void rawIdea;
  void requestGitHubComment(42, "Only after the visitor confirms");
  void requestIdeaSubmission({ prompt: "Only after the visitor confirms" });
}
