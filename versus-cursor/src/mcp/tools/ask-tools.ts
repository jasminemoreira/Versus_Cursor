// MCP Tool: put a question to the user and wait for the answer.
// Ported from Versus LocalQwen; multi-select added for Cursor.
//
// The methodology used to ask through Claude Code's AskUserQuestion — a tool Cursor does not
// have. Asking in chat prose stops the model only as far as the model chooses to stop: against an
// agentic model that is not far, and phases advanced with the questions answered by the model.
//
// Elicitation is the protocol's own answer. The server asks, the client renders a form, and the
// value comes back from the PERSON — not from a generation. Measured in Cursor 3.32.4: the client
// announces `elicitation: { form: {} }` (protocol 2025-11-25), shows the form and returns
// `{action: "accept", content: {...}}` with the person's choice. Cursor also has a native
// "Questions" panel, but it does not pass through hooks or the server: nothing can verify it was
// used, so the guidance names ask_user and keeps the native panel as the fallback.

import { Tool } from "@modelcontextprotocol/sdk/types.js";

/** What the handler needs from the server, kept narrow so it can be faked in tests. */
export interface Elicitor {
  supportsElicitation(): boolean;
  elicit(params: {
    message: string;
    requestedSchema: {
      type: "object";
      properties: Record<string, unknown>;
      required?: string[];
    };
  }): Promise<{ action: "accept" | "decline" | "cancel"; content?: Record<string, unknown> }>;
}

export const askUserTool: Tool = {
  name: "ask_user",
  description:
    "Puts a decision to the user and WAITS for their answer (a form in Cursor). Use it for every " +
    "decision the methodology says belongs to the user — never decide one yourself, and never write " +
    "the question as text and keep going.\n\n" +
    "One question per call: for several decisions, call it once per decision. The answer comes back " +
    "from the user, so you cannot proceed without it. If it returns elicitation-unavailable, ask with " +
    "Cursor's own question tool or in chat with numbered options, and STOP your turn there.",
  inputSchema: {
    type: "object" as const,
    properties: {
      question: {
        type: "string",
        description: "The question, in one sentence. State what is being decided.",
      },
      options: {
        type: "array",
        items: { type: "string" },
        description:
          "The choices, recommended one first, each a short phrase with its rationale — " +
          "e.g. 'Complete product (recommended) — everything in one cycle'. " +
          "Omit only for a genuinely open question.",
      },
      multi_select: {
        type: "boolean",
        description: "true when the options are not exclusive (the user may pick several). Default false.",
      },
      context: {
        type: "string",
        description: "Optional: why this is being asked now, and what the answer decides.",
      },
    },
    required: ["question"],
  },
};

/** The literal a caller can look for to tell "the user said no" from "the host cannot ask". */
export const ELICITATION_UNAVAILABLE = "elicitation-unavailable";

/**
 * How long an ask_user form may stay open. The MCP SDK gives every request 60 s unless told
 * otherwise, and a person who picks "Other" and types an answer in their own words easily
 * takes longer: the form expired mid-sentence, the tool returned an error, and the model
 * asked again, offering fewer options "to be quicker". A question waits for the person.
 */
export const ASK_USER_TIMEOUT_MS = 30 * 60_000;

/** The form never came back: it expired, or the client failed to show it. */
export function askFailed(err: unknown, question: string): string {
  const message = err instanceof Error ? err.message : String(err);
  const timedOut = (err as { code?: number } | undefined)?.code === -32001 || /timed?\s*out/i.test(message);
  return JSON.stringify(
    timedOut
      ? {
          status: "timeout",
          question,
          instruction:
            "The form expired before the user finished answering; they may still have been typing. " +
            "It is not impatience and not a refusal. Do NOT re-ask with fewer or simpler options and do " +
            "not ask them to be quicker. Tell them the form expired, ask the same question in chat, and " +
            "wait for their reply.",
        }
      : {
          status: "error",
          question,
          error: message.slice(0, 300),
          instruction:
            "The form could not be shown or did not come back. Ask the same question in chat and wait " +
            "for the user's reply; do not decide for them.",
        }
  );
}

/** The way out of a closed list, offered as one of its entries rather than a second field. */
export const OTHER_OPTION = "Other — let me answer in my own words";

export async function handleAskUser(
  elicitor: Elicitor,
  args: { question?: string; options?: unknown; multi_select?: unknown; context?: string }
): Promise<string> {
  const question = String(args.question ?? "").trim();
  if (!question) {
    return JSON.stringify({ error: "A question is required." });
  }

  const options = Array.isArray(args.options)
    ? [...new Set(args.options.map((o) => String(o).trim()).filter((o) => o.length > 0))]
    : [];
  const multi = (args.multi_select === true || args.multi_select === "true") && options.length > 0;

  if (!elicitor.supportsElicitation()) {
    // Said plainly rather than thrown: the model has a correct fallback, and an error would send
    // it looking for a different tool. (Measured: Cursor's CLI in `-p` mode cannot show a form.)
    return JSON.stringify({
      status: ELICITATION_UNAVAILABLE,
      instruction:
        "This host cannot show a form. Ask the question with Cursor's own question tool if you have it, " +
        "otherwise in chat with numbered options (recommended first) — then STOP your turn and wait. " +
        "Do not answer it yourself and do not continue.",
      question,
      options,
      multi_select: multi,
    });
  }

  const message = [args.context?.trim(), question].filter(Boolean).join("\n\n");
  // ONE property, deliberately: a second field (a notes box, however optional) turns every
  // question into a two-step form. The escape from a closed list is an entry IN the list.
  const choices = [...options, OTHER_OPTION];
  const answer =
    options.length === 0
      ? { type: "string" as const, title: "Your answer" }
      : multi
        ? {
            type: "array" as const,
            title: "Your choices",
            description: `Pick all that apply, or '${OTHER_OPTION}' to answer in your own words.`,
            items: { type: "string" as const, enum: choices },
          }
        : {
            type: "string" as const,
            title: "Your choice",
            description: `Pick one, or '${OTHER_OPTION}' to answer in your own words.`,
            enum: choices,
          };

  let result: Awaited<ReturnType<Elicitor["elicit"]>>;
  try {
    result = await elicitor.elicit({
      message,
      requestedSchema: { type: "object", properties: { answer }, required: ["answer"] },
    });
  } catch (err) {
    return askFailed(err, question);
  }

  if (result.action !== "accept") {
    return JSON.stringify({
      status: result.action,
      instruction:
        result.action === "decline"
          ? "The user declined to answer. Do not decide for them — ask what they would prefer, " +
            "or stop and let them direct the work."
          : "The user dismissed the form without answering. Ask again, or stop and wait.",
      question,
    });
  }

  const raw = result.content?.answer;
  const given = (Array.isArray(raw) ? raw : [raw]).map((v) => String(v ?? "").trim()).filter(Boolean);

  if (given.includes(OTHER_OPTION)) {
    return JSON.stringify({
      status: "open-answer-requested",
      question,
      ...(given.length > 1 ? { alsoSelected: given.filter((g) => g !== OTHER_OPTION) } : {}),
      instruction:
        "The user wants to answer in their own words. Call ask_user again with the same question " +
        "and NO options, so they get a free-text field. Do not guess what they meant.",
    });
  }
  if (given.length === 0) {
    return JSON.stringify({
      status: "empty",
      question,
      instruction: "The form came back without an answer. Ask again; do not assume one.",
    });
  }

  return JSON.stringify({
    status: "answered",
    question,
    answer: multi ? given : given[0],
    nextStep:
      "Record it with record_decision (proposedBy/approvedBy: user) so it survives this session, then act on it. " +
      "The answer came from the user — do not restate it as a question.",
  });
}
