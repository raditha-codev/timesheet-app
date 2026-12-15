import React, { useRef, useState } from 'react';
import {
  Alert,
  Box,
  Button,
  Chip,
  CircularProgress,
  Paper,
  Stack,
  Table,
  TableBody,
  TableCell,
  TableContainer,
  TableHead,
  TableRow,
  TextField,
  Typography,
} from '@mui/material';
import {
  Send as SendIcon,
  SmartToy as AssistantIcon,
  Person as PersonIcon,
} from '@mui/icons-material';
import { useChatMutation } from '../hooks/useChat';
import type { ChatMessage, ChatToolResult } from '../types/api';

const SUGGESTED_QUESTIONS: readonly string[] = [
  'How many hours did I log in total?',
  'Show my recent work entries',
  'Search my entries for meeting',
  'Give me a summary for Acme',
];

const formatToolLabel = (tool: string): string =>
  tool.replace(/_/g, ' ').replace(/\b\w/g, (char) => char.toUpperCase());

const ResultTable: React.FC<{ result: ChatToolResult }> = ({ result }) => {
  if (!result.columns.length || !result.rows.length) {
    return null;
  }

  return (
    <Box sx={{ mt: 1.5 }}>
      <Typography variant="caption" color="text.secondary" sx={{ display: 'block', mb: 0.5 }}>
        {formatToolLabel(result.tool)}
      </Typography>
      <TableContainer component={Paper} variant="outlined">
        <Table size="small">
          <TableHead>
            <TableRow>
              {result.columns.map((column) => (
                <TableCell key={column} sx={{ fontWeight: 'bold' }}>
                  {column}
                </TableCell>
              ))}
            </TableRow>
          </TableHead>
          <TableBody>
            {result.rows.map((row, rowIndex) => (
              <TableRow key={`${result.tool}-${rowIndex}`}>
                {result.columns.map((column) => (
                  <TableCell key={column}>
                    {row[column] !== undefined && row[column] !== null ? String(row[column]) : ''}
                  </TableCell>
                ))}
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </TableContainer>
    </Box>
  );
};

const AssistantPage: React.FC = () => {
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [input, setInput] = useState('');
  const [error, setError] = useState('');
  const nextIdRef = useRef(0);

  const chatMutation = useChatMutation();

  const submitQuestion = (rawText: string) => {
    const trimmed = rawText.trim();
    if (!trimmed || chatMutation.isPending) {
      return;
    }

    setError('');
    nextIdRef.current += 1;
    const userMessage: ChatMessage = {
      id: `user-${nextIdRef.current}`,
      role: 'user',
      content: trimmed,
    };

    setMessages((prev) => [...prev, userMessage]);
    setInput('');

    chatMutation.mutate(trimmed, {
      onSuccess: (response) => {
        nextIdRef.current += 1;
        const assistantMessage: ChatMessage = {
          id: `assistant-${nextIdRef.current}`,
          role: 'assistant',
          content: response.answer,
          results: response.results,
        };
        setMessages((prev) => [...prev, assistantMessage]);
      },
      onError: (err: unknown) => {
        const apiErr = err as { response?: { data?: { error?: string } } };
        setError(apiErr.response?.data?.error || 'Failed to get response from assistant');
      },
    });
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    submitQuestion(input);
  };

  return (
    <Box sx={{ display: 'flex', flexDirection: 'column', height: 'calc(100vh - 120px)', minHeight: 480 }}>
      <Box mb={2}>
        <Typography variant="h4" gutterBottom>
          Timesheet Assistant
        </Typography>
        <Typography variant="body2" color="text.secondary">
          Ask questions about your logged hours, clients, and work entries. Queries execute locally so your row data never leaves the server.
        </Typography>
      </Box>

      <Stack direction="row" spacing={1} flexWrap="wrap" useFlexGap mb={2}>
        {SUGGESTED_QUESTIONS.map((question) => (
          <Chip
            key={question}
            label={question}
            variant="outlined"
            color="primary"
            clickable
            disabled={chatMutation.isPending}
            onClick={() => submitQuestion(question)}
          />
        ))}
      </Stack>

      {error && (
        <Alert severity="error" sx={{ mb: 2 }} onClose={() => setError('')}>
          {error}
        </Alert>
      )}

      <Paper
        variant="outlined"
        sx={{
          flexGrow: 1,
          overflowY: 'auto',
          p: 2,
          mb: 2,
          bgcolor: 'grey.50',
        }}
      >
        {messages.length === 0 ? (
          <Box
            sx={{
              height: '100%',
              display: 'flex',
              flexDirection: 'column',
              alignItems: 'center',
              justifyContent: 'center',
              textAlign: 'center',
              color: 'text.secondary',
              gap: 1,
            }}
          >
            <AssistantIcon sx={{ fontSize: 40, color: 'primary.main' }} />
            <Typography variant="body1">
              Ask a question or click one of the suggestions above to get started.
            </Typography>
          </Box>
        ) : (
          <Stack spacing={2}>
            {messages.map((message) => {
              const isUser = message.role === 'user';
              return (
                <Box
                  key={message.id}
                  sx={{
                    display: 'flex',
                    justifyContent: isUser ? 'flex-end' : 'flex-start',
                  }}
                >
                  <Paper
                    elevation={1}
                    sx={{
                      p: 2,
                      maxWidth: isUser ? '75%' : '90%',
                      bgcolor: isUser ? 'primary.main' : 'background.paper',
                      color: isUser ? 'primary.contrastText' : 'text.primary',
                      borderRadius: 2,
                    }}
                  >
                    <Stack direction="row" spacing={1} alignItems="center" mb={0.5}>
                      {isUser ? <PersonIcon fontSize="small" /> : <AssistantIcon fontSize="small" color="primary" />}
                      <Typography variant="caption" sx={{ fontWeight: 'bold', opacity: 0.85 }}>
                        {isUser ? 'You' : 'Assistant'}
                      </Typography>
                    </Stack>
                    <Typography variant="body1" sx={{ whiteSpace: 'pre-wrap' }}>
                      {message.content}
                    </Typography>
                    {!isUser && message.results && message.results.length > 0 && (
                      <Box>
                        {message.results.map((result, idx) => (
                          <ResultTable key={`${message.id}-res-${idx}`} result={result} />
                        ))}
                      </Box>
                    )}
                  </Paper>
                </Box>
              );
            })}
            {chatMutation.isPending && (
              <Box sx={{ display: 'flex', justifyContent: 'flex-start' }}>
                <Paper elevation={1} sx={{ p: 2, borderRadius: 2 }}>
                  <Stack direction="row" spacing={1.5} alignItems="center">
                    <CircularProgress size={18} />
                    <Typography variant="body2" color="text.secondary">
                      Querying your timesheet...
                    </Typography>
                  </Stack>
                </Paper>
              </Box>
            )}
          </Stack>
        )}
      </Paper>

      <Paper component="form" onSubmit={handleSubmit} sx={{ p: 1.5 }}>
        <Stack direction="row" spacing={1.5} alignItems="center">
          <TextField
            fullWidth
            size="small"
            label="Ask about your timesheet"
            placeholder="e.g. How many hours did I log last week?"
            value={input}
            onChange={(e) => setInput(e.target.value)}
            disabled={chatMutation.isPending}
          />
          <Button
            type="submit"
            variant="contained"
            endIcon={<SendIcon />}
            disabled={!input.trim() || chatMutation.isPending}
          >
            Send
          </Button>
        </Stack>
      </Paper>
    </Box>
  );
};

export default AssistantPage;
