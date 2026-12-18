import type { CodemodeJsonSchema, CodemodeTool } from "@earendil-works/pi-codemode";
import {
	DISCOVERY_GLOBALS,
	discover,
	type DiscoveryCatalog,
	type DiscoveryTool,
	type DiscoveryGlobal,
} from "@earendil-works/pi-codemode/discovery";
import type { ToolInfo } from "@oh-my-pi/pi-coding-agent";

const EXCLUDED_TOOLS = new Set(["eval", "script", "codemode", "checkpoint", "rewind", "yield"]);

export interface ToolBridgeCatalog {
	readonly discovery: DiscoveryCatalog;
	readonly tools: readonly ToolInfo[];
}

function namespaceName(serverName: string): string {
	return `mcp__${serverName.replace(/[^A-Za-z0-9_]/g, "_")}`;
}

export function buildToolCatalog(tools: readonly ToolInfo[], activeNames?: readonly string[]): ToolBridgeCatalog {
	const active = activeNames && activeNames.length > 0 ? new Set(activeNames) : undefined;
	const usable = tools.filter(tool => {
		if (EXCLUDED_TOOLS.has(tool.name)) return false;
		if (active && !active.has(tool.name)) return false;
		return true;
	});
	const namespaces = new Map<string, { name: string; description: string; aliases: string[] }>();
	const discoveryTools: DiscoveryTool[] = usable.map(tool => {
		const schema = tool.parameters as CodemodeJsonSchema;
		if (!tool.mcpServerName) {
			return {
				name: tool.name,
				description: tool.description,
				inputSchema: schema,
			};
		}
		const namespace = namespaceName(tool.mcpServerName);
		if (!namespaces.has(namespace)) {
			namespaces.set(namespace, {
				name: namespace,
				description: `MCP tools from ${tool.mcpServerName}`,
				aliases: [tool.mcpServerName],
			});
		}
		return {
			name: tool.name,
			namespace,
			description: tool.description,
			inputSchema: schema,
		};
	});
	return {
		discovery: {
			tools: discoveryTools,
			namespaces: [...namespaces.values()],
		},
		tools: usable,
	};
}

export function buildSandboxTools(
	catalog: ToolBridgeCatalog,
	invoke: (name: string, args: unknown, signal?: AbortSignal) => Promise<unknown>,
): CodemodeTool[] {
	return catalog.discovery.tools.map(tool => ({
		name: tool.name,
		description: tool.description,
		inputSchema: tool.inputSchema,
		execute: (args, context) => invoke(tool.name, args, context.signal),
	}));
}

export function buildDiscoveryGlobals(catalog: ToolBridgeCatalog): CodemodeTool[] {
	return DISCOVERY_GLOBALS.map((name: DiscoveryGlobal) => ({
		name,
		spread: true,
		description: `Discover callable tools through ${name}().`,
		execute: (args: unknown) => {
			const callArgs = Array.isArray(args) ? args : [args];
			return discover(catalog.discovery, name, callArgs);
		},
	}));
}
