import { useNavigate } from "@tanstack/react-router";
import { useGT } from "gt-react";
import { BotMessageSquareIcon } from "lucide-react";

import { ContextChip, ContextChipLabel } from "../components/ContextChip";
import type { OpenBotThreadLink } from "./openBotThreadLinks";

/** A link to a bot's thread in an agent's message; it opens the thread in the OpenBot view. */
export function OpenBotThreadLinkChip(props: {
  readonly link: OpenBotThreadLink;
  readonly label: string;
}) {
  const gt = useGT();
  const navigate = useNavigate();
  const { agentId, taskId } = props.link;
  const label = props.label || gt`Bot thread`;
  return (
    <ContextChip
      kind="thread"
      render={
        <button
          type="button"
          onClick={() =>
            void navigate({ to: "/openbot", search: { kind: "agent", id: agentId, task: taskId } })
          }
        />
      }
      aria-label={gt`OpenBot thread, ${{ label }}`}
    >
      <BotMessageSquareIcon />
      <ContextChipLabel>{label}</ContextChipLabel>
    </ContextChip>
  );
}
