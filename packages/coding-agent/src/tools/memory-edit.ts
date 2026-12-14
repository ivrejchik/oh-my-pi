import { type } from "@oh-my-pi/omptype";
import { prompt } from "@oh-my-pi/pi-utils";
import type { AgentTool, AgentToolResult } from "@oh-my-pi/pi-agent-core";
import { parseClaudeMemMemoryRef } from "../claude-mem/state";
import memoryEditDescription from "../prompts/tools/memory-edit.md" with { type: "text" };
import type { ToolSession } from ".";
import { cfgMemoryBackend } from "../memory-backend/settings";
import { requireClaudeMem, requireMnemopi } from "./memory-tool-support";

const memoryEditSchema = type({
	op: type("'update' | 'forget' | 'invalidate'").describe("memory edit operation"),
	id: type("string").describe("memory id from recall output"),
	"content?": type("string").describe("replacement content for update"),
	"importance?": type("number").describe("replacement importance for update (0–1)"),
	"replacement_id?": type("string").describe("replacement memory id for invalidate"),
});

export type MemoryEditParams = typeof memoryEditSchema.infer;

export class MemoryEditTool implements AgentTool<typeof memoryEditSchema> {
	readonly name = "memory_edit";
	readonly approval = "read" as const;
	readonly label = "Memory Edit";
	get description(): string {
		return prompt.render(memoryEditDescription);
	}
	readonly parameters = memoryEditSchema;
	readonly strict = true;
	readonly loadMode = "discoverable";
	readonly summary = "Update, forget, or invalidate long-term memories";

	constructor(private readonly session: ToolSession) {}

	static createIf(session: ToolSession): MemoryEditTool | null {
		const backend = cfgMemoryBackend.get(session.settings);
		return backend === "mnemopi" || backend === "claude-mem" ? new MemoryEditTool(session) : null;
	}

	async execute(_id: string, params: MemoryEditParams): Promise<AgentToolResult> {
		if (cfgMemoryBackend.get(this.session.settings) === "claude-mem") return this.#executeClaudeMem(params);
		const state = requireMnemopi(this.session);
		const { op, id, content, importance } = params;
		if (op === "update" && content === undefined && importance === undefined) {
			throw new Error("memory_edit update requires content or importance.");
		}
		const result = await state.editScopedMemory(op, id, {
			content,
			importance: importance === undefined ? undefined : Math.max(0, Math.min(1, importance)),
			replacementId: params.replacement_id,
		});
		const location = result.bank ? ` in bank ${result.bank}${result.store ? ` (${result.store})` : ""}` : "";
		let text = `Memory ${id} ${result.status}${location}.`;
		if (result.status === "not_found") text = `Memory ${id} was not found${location}.`;
		else if (result.status === "not_editable") {
			text = `Memory ${id} is a read-only fact${location}; it cannot be edited. Read it with memory://${id}.`;
		}
		return { content: [{ type: "text", text }], details: result };
	}

	async #executeClaudeMem(params: MemoryEditParams): Promise<AgentToolResult> {
		const state = requireClaudeMem(this.session);
		if (params.op !== "forget") {
			return {
				content: [
					{
						type: "text",
						text: "claude-mem supports only `forget`; observations cannot be updated or invalidated in place. Retain a corrected note instead.",
					},
				],
				isError: true,
				details: { status: "unsupported" },
			};
		}
		const ref = parseClaudeMemMemoryRef(params.id);
		if (!ref) {
			return {
				content: [
					{ type: "text", text: `Memory id ${params.id} is not a claude-mem id; use an id returned by recall.` },
				],
				isError: true,
				details: { status: "invalid_id" },
			};
		}
		if (ref.kind === "session") {
			return {
				content: [{ type: "text", text: "Session summaries cannot be deleted." }],
				isError: true,
				details: { status: "unsupported" },
			};
		}
		const ok = await state.forget(ref.id);
		return {
			content: [{ type: "text", text: ok ? `Memory #${ref.id} forgotten.` : `Memory #${ref.id} was not found.` }],
			details: { status: ok ? "forgotten" : "not_found" },
		};
	}
}
