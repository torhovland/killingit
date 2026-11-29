import type { ReactNode } from "react";
import { cn } from "./cn";

/**
 * The athlete's side of a conversation: the label above the note, matching
 * `CoachReply`'s label-above-text structure so the two sides read the same
 * way. A card that lets the athlete edit the note passes that action in, and
 * it sits beside the label. Line breaks the athlete typed are kept, since a
 * short note is not the coach's paragraph structure.
 */
export function AthleteNote({
  label,
  text,
  testId,
  action,
  className,
}: {
  /** The label row's wording, such as `You:` or `Your weekly note:`. */
  label: string;
  text: string;
  /** The caller's test id, so each card keeps its existing hook. */
  testId?: string;
  /** An action shown beside the label, such as the edit link. */
  action?: ReactNode;
  className?: string;
}) {
  return (
    <div
      className={cn("flex flex-col gap-1 text-base", className)}
      data-testid={testId}
    >
      <div className="flex flex-wrap items-baseline gap-2">
        <span className="font-medium">{label}</span>
        {action}
      </div>
      <p className="whitespace-pre-line">{text}</p>
    </div>
  );
}
