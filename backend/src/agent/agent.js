const OpenAI = require('openai');
const { envPositiveInt } = require('../config/env');
const { TOOL_DEFINITIONS, executeTool } = require('./tools');

const DEFAULT_BASE_URL = 'https://api.openai.com/v1';
const DEFAULT_MODEL = 'gpt-4o-mini';
const DEFAULT_TIMEOUT_MS = 15000;

const SYSTEM_PROMPT = [
  'You are a timesheet assistant.',
  'Translate the user question into one or more tool calls from the provided tools.',
  'Never invent or assume work entry data; always call the appropriate tool.',
  'If the user asks about dates relative to today, use ISO YYYY-MM-DD dates based on the current date provided.'
].join(' ');

function getConfig() {
  return {
    apiKey: process.env.LLM_API_KEY,
    baseUrl: (process.env.LLM_BASE_URL || DEFAULT_BASE_URL).replace(/\/+$/, ''),
    model: process.env.LLM_MODEL || DEFAULT_MODEL,
    timeoutMs: envPositiveInt('LLM_TIMEOUT_MS', DEFAULT_TIMEOUT_MS)
  };
}

function createOpenAIClient(config) {
  return new OpenAI({
    apiKey: config.apiKey,
    baseURL: config.baseUrl,
    timeout: config.timeoutMs
  });
}

function parseToolArgs(rawArgs) {
  if (rawArgs && typeof rawArgs === 'object' && !Array.isArray(rawArgs)) {
    return rawArgs;
  }
  if (typeof rawArgs !== 'string' || !rawArgs.trim()) {
    return {};
  }
  try {
    const parsed = JSON.parse(rawArgs);
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

function formatDateRange(dateFrom, dateTo) {
  if (dateFrom && dateTo) {
    return ` from ${dateFrom} to ${dateTo}`;
  }
  if (dateFrom) {
    return ` since ${dateFrom}`;
  }
  if (dateTo) {
    return ` through ${dateTo}`;
  }
  return '';
}

function formatResultAnswer(result) {
  const { tool, args, data } = result;

  if (tool === 'aggregate_hours') {
    if (data.clientFound === false) {
      return `No client matching "${data.requestedClient}" was found.`;
    }
    const clientPart = data.clientName ? ` for ${data.clientName}` : '';
    const datePart = formatDateRange(args.date_from, args.date_to);
    const entryWord = data.entryCount === 1 ? 'entry' : 'entries';
    return `You logged ${data.totalHours} hours across ${data.entryCount} ${entryWord}${clientPart}${datePart}.`;
  }

  if (tool === 'list_entries') {
    if (data.clientFound === false) {
      return `No client matching "${data.requestedClient}" was found.`;
    }
    const count = data.entries.length;
    const clientPart = data.clientName ? ` for ${data.clientName}` : '';
    const datePart = formatDateRange(args.date_from, args.date_to);
    const catPart = args.category ? ` in category "${args.category}"` : '';
    if (count === 0) {
      return `No work entries found${clientPart}${catPart}${datePart}.`;
    }
    const entryWord = count === 1 ? 'entry' : 'entries';
    return `Found ${count} work ${entryWord}${clientPart}${catPart}${datePart}.`;
  }

  if (tool === 'client_summary') {
    if (data.clientFound === false) {
      return `No client matching "${data.requestedClient}" was found.`;
    }
    const entryWord = data.entryCount === 1 ? 'entry' : 'entries';
    if (data.entryCount === 0) {
      return `${data.clientName} has 0 logged hours across 0 entries.`;
    }
    const range = data.firstDate && data.lastDate
      ? ` (${data.firstDate} to ${data.lastDate})`
      : '';
    return `${data.clientName}: ${data.totalHours} hours across ${data.entryCount} ${entryWord}${range}.`;
  }

  if (tool === 'search_entries') {
    const count = data.entries.length;
    if (count === 0) {
      return `No work entries matched "${data.query}".`;
    }
    const entryWord = count === 1 ? 'entry' : 'entries';
    return `Found ${count} matching ${entryWord} for "${data.query}".`;
  }

  return 'Completed query.';
}

/**
 * Single-shot tool-calling agent.
 * Sends ONLY the user's question and tool schemas to the LLM.
 * Executes returned tool calls locally and formats answers with deterministic local templates.
 * Row data / tool results are NEVER sent back to the LLM.
 */
async function runAgent(db, userEmail, message, options = {}) {
  const config = getConfig();
  const client = options.client || (config.apiKey ? createOpenAIClient(config) : null);

  if (!client) {
    return {
      answer: 'The assistant is not configured yet (LLM_API_KEY is not set). Configure LLM_API_KEY in backend/.env to enable natural-language queries.',
      toolCalls: [],
      results: []
    };
  }

  const today = typeof options.today === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(options.today)
    ? options.today
    : new Date().toISOString().slice(0, 10);

  let completion;
  try {
    completion = await client.chat.completions.create({
      model: config.model,
      temperature: 0,
      messages: [
        { role: 'system', content: `${SYSTEM_PROMPT} Today is ${today}.` },
        { role: 'user', content: message }
      ],
      tools: TOOL_DEFINITIONS,
      tool_choice: 'auto'
    });
  } catch (err) {
    console.warn(`Chat agent LLM call failed: ${err.message}`);
    return {
      answer: 'Sorry, I could not reach the assistant model right now. Please try again shortly.',
      toolCalls: [],
      results: []
    };
  }

  const llmMessage = completion?.choices?.[0]?.message;
  if (!llmMessage || typeof llmMessage !== 'object') {
    return {
      answer: 'Sorry, I received an unusable response from the assistant model. Please rephrase your question.',
      toolCalls: [],
      results: []
    };
  }

  const rawToolCalls = Array.isArray(llmMessage.tool_calls) ? llmMessage.tool_calls : [];

  if (rawToolCalls.length === 0) {
    const textContent = typeof llmMessage.content === 'string' ? llmMessage.content.trim() : '';
    return {
      answer: textContent || 'I could not determine which timesheet query to run. Try asking about your hours, clients, or searching entries.',
      toolCalls: [],
      results: []
    };
  }

  const toolCalls = [];
  const results = [];
  const answerParts = [];

  for (const call of rawToolCalls) {
    const toolName = call?.function?.name;
    const parsedArgs = parseToolArgs(call?.function?.arguments);

    if (typeof toolName !== 'string' || parsedArgs === null) {
      continue;
    }

    const result = await executeTool(db, userEmail, toolName, parsedArgs);
    if (!result) {
      continue;
    }

    toolCalls.push({ name: toolName, arguments: parsedArgs });
    results.push(result);
    answerParts.push(formatResultAnswer(result));
  }

  if (results.length === 0) {
    return {
      answer: 'Sorry, the assistant returned an unrecognized or malformed tool call. Please try rephrasing your question.',
      toolCalls: [],
      results: []
    };
  }

  return {
    answer: answerParts.join(' '),
    toolCalls,
    results
  };
}

module.exports = {
  runAgent,
  formatResultAnswer,
  parseToolArgs
};
