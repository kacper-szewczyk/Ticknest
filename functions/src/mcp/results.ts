import type { CallToolResult } from '@modelcontextprotocol/sdk/types.js'
import { HttpsError } from 'firebase-functions/v2/https'
import { ToolInputError } from './workspaceData'

export function jsonResult(structuredContent: Record<string, unknown>): CallToolResult {
  return { content: [{ type: 'text', text: JSON.stringify(structuredContent) }], structuredContent }
}

function errorResult(message: string): CallToolResult {
  return { isError: true, content: [{ type: 'text', text: message }] }
}

/**
 * Runs a tool, turning a mistake the agent can fix into an error result it can read and act on: a
 * `ToolInputError`, or an `HttpsError` from logic shared with the callables, whose messages are written for people.
 */
export async function run(handler: () => Promise<Record<string, unknown>>): Promise<CallToolResult> {
  try {
    return jsonResult(await handler())
  } catch (error) {
    if (error instanceof ToolInputError) return errorResult(error.message)
    if (error instanceof HttpsError && error.code !== 'internal' && error.code !== 'unknown') {
      return errorResult(error.message)
    }
    throw error
  }
}
