import React, { useEffect, useState } from 'react';
import {
  Box,
  Typography,
  Button,
  Paper,
  Table,
  TableBody,
  TableCell,
  TableContainer,
  TableHead,
  TableRow,
  IconButton,
  Dialog,
  DialogTitle,
  DialogContent,
  DialogActions,
  TextField,
  Alert,
  CircularProgress,
  FormControl,
  InputLabel,
  Select,
  MenuItem,
  Chip,
  InputAdornment,
  Stack,
  Tooltip,
} from '@mui/material';
import {
  Add as AddIcon,
  Edit as EditIcon,
  Delete as DeleteIcon,
  AutoAwesome as CategorizeIcon,
  Search as SearchIcon,
  Close as CloseIcon,
  LocalOffer as AutoCategorizeIcon,
  Check as CheckIcon,
} from '@mui/icons-material';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { DatePicker } from '@mui/x-date-pickers/DatePicker';
import { LocalizationProvider } from '@mui/x-date-pickers/LocalizationProvider';
import { AdapterDateFns } from '@mui/x-date-pickers/AdapterDateFns';
import { format, isValid, parseISO } from 'date-fns';
import apiClient from '../api/client';
import { useClients } from '../hooks/useClients';
import { useSearchWorkEntries } from '../hooks/useSearchWorkEntries';
import { useSuggestCategory, useUpdateWorkEntryCategory } from '../hooks/useCategorize';
import {
  CATEGORY_TAXONOMY,
  type CategoryName,
  type SuggestCategoryResponse,
  type WorkEntry,
} from '../types/api';

const WorkEntriesPage: React.FC = () => {
  const [open, setOpen] = useState(false);
  const [editingEntry, setEditingEntry] = useState<WorkEntry | null>(null);
  const [dateEdited, setDateEdited] = useState(false);
  const [formData, setFormData] = useState<{
    clientId: number;
    hours: string;
    description: string;
    date: Date | null;
  }>({
    clientId: 0,
    hours: '',
    description: '',
    date: new Date(),
  });
  const [error, setError] = useState('');
  const [info, setInfo] = useState('');
  const [searchQuery, setSearchQuery] = useState('');
  const [debouncedSearchQuery, setDebouncedSearchQuery] = useState('');
  const [pendingSuggestion, setPendingSuggestion] = useState<{
    entryId: number;
    suggestion: SuggestCategoryResponse;
    overrideCategory: CategoryName;
  } | null>(null);

  useEffect(() => {
    const trimmed = searchQuery.trim();
    const timer = window.setTimeout(() => {
      setDebouncedSearchQuery(trimmed);
    }, trimmed ? 300 : 0);
    return () => window.clearTimeout(timer);
  }, [searchQuery]);

  const queryClient = useQueryClient();

  const { data: workEntriesData, isLoading: entriesLoading } = useQuery({
    queryKey: ['workEntries'],
    queryFn: () => apiClient.getWorkEntries(),
  });

  const isSearching = debouncedSearchQuery.length > 0;
  const { data: searchData, isFetching: searchFetching } = useSearchWorkEntries(debouncedSearchQuery);

  const suggestCategoryMutation = useSuggestCategory();
  const updateCategoryMutation = useUpdateWorkEntryCategory();

  const { data: clientsData, isLoading: clientsLoading } = useClients();

  const createMutation = useMutation({
    mutationFn: (entryData: { clientId: number; hours: number; description?: string; date: string }) =>
      apiClient.createWorkEntry(entryData),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['workEntries'] });
      void queryClient.invalidateQueries({ queryKey: ['searchWorkEntries'] });
      handleClose();
    },
    onError: (err: unknown) => {
      const error = err as { response?: { data?: { error?: string } } };
      setError(error.response?.data?.error || 'Failed to create work entry');
    },
  });

  const updateMutation = useMutation({
    mutationFn: ({ id, data }: { id: number; data: { clientId?: number; hours?: number; description?: string; date?: string } }) =>
      apiClient.updateWorkEntry(id, data),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['workEntries'] });
      void queryClient.invalidateQueries({ queryKey: ['searchWorkEntries'] });
      handleClose();
    },
    onError: (err: unknown) => {
      const error = err as { response?: { data?: { error?: string } } };
      setError(error.response?.data?.error || 'Failed to update work entry');
    },
  });

  const deleteMutation = useMutation({
    mutationFn: (id: number) => apiClient.deleteWorkEntry(id),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['workEntries'] });
      void queryClient.invalidateQueries({ queryKey: ['searchWorkEntries'] });
    },
    onError: (err: unknown) => {
      const error = err as { response?: { data?: { error?: string } } };
      setError(error.response?.data?.error || 'Failed to delete work entry');
    },
  });

  const categorizeMutation = useMutation({
    mutationFn: (id: number) => apiClient.categorizeWorkEntry(id),
    onSuccess: (result) => {
      void queryClient.invalidateQueries({ queryKey: ['workEntries'] });
      void queryClient.invalidateQueries({ queryKey: ['searchWorkEntries'] });
      // Blank entries never call the LLM, so a fallback for them says nothing about its availability.
      const llmWasCalled = Boolean(result.workEntry.description?.trim());
      if (result.source === 'fallback' && result.keptExisting && llmWasCalled) {
        setInfo('LLM unavailable, kept the existing category and summary.');
      }
    },
    onError: (err: unknown) => {
      const error = err as { response?: { data?: { error?: string } } };
      setError(error.response?.data?.error || 'Failed to categorize work entry');
    },
  });

  const allWorkEntries = workEntriesData?.workEntries || [];
  const workEntries: WorkEntry[] = isSearching
    ? (searchData?.results || [])
    : allWorkEntries;
  const clients = clientsData?.clients || [];
  const normalizedClientNames = clients.map((client) => client.name.replace(/\s+/g, ' ').trim());
  const hasDuplicateClientNames = new Set(normalizedClientNames).size !== clients.length;

  const handleAutoCategorize = (entry: WorkEntry) => {
    setError('');
    setInfo('');
    suggestCategoryMutation.mutate(
      { entry_id: entry.id },
      {
        onSuccess: (suggestion) => {
          setPendingSuggestion({
            entryId: entry.id,
            suggestion,
            overrideCategory: suggestion.category,
          });
        },
        onError: (err: unknown) => {
          const apiErr = err as { response?: { data?: { error?: string } } };
          setError(apiErr.response?.data?.error || 'Failed to suggest category');
        },
      }
    );
  };

  const handleApplyCategory = (entryId: number, category: CategoryName) => {
    setError('');
    updateCategoryMutation.mutate(
      { id: entryId, category },
      {
        onSuccess: () => {
          setPendingSuggestion(null);
          setInfo(`Category set to ${category}.`);
        },
        onError: (err: unknown) => {
          const apiErr = err as { response?: { data?: { error?: string } } };
          setError(apiErr.response?.data?.error || 'Failed to update category');
        },
      }
    );
  };

  const handleOpen = (entry?: WorkEntry) => {
    setDateEdited(false);
    if (entry) {
      const localDate = parseISO(entry.date);
      setEditingEntry(entry);
      setFormData({
        clientId: entry.client_id,
        hours: entry.hours.toString(),
        description: entry.description || '',
        date: format(localDate, 'yyyy-MM-dd') === entry.date ? localDate : null,
      });
    } else {
      setEditingEntry(null);
      setFormData({
        clientId: 0,
        hours: '',
        description: '',
        date: new Date(),
      });
    }
    setError('');
    setOpen(true);
  };

  const handleClose = () => {
    setOpen(false);
    setEditingEntry(null);
    setFormData({
      clientId: 0,
      hours: '',
      description: '',
      date: new Date(),
    });
    setError('');
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    setError('');

    if (!formData.clientId) {
      setError('Please select a client');
      return;
    }

    const hours = Number.parseFloat(formData.hours);
    if (!hours || hours <= 0 || hours > 24) {
      setError('Hours must be between 0 and 24');
      return;
    }

    const entryData = {
      clientId: formData.clientId,
      hours,
      description: formData.description || undefined,
    };

    if (editingEntry && !dateEdited) {
      updateMutation.mutate({ id: editingEntry.id, data: entryData });
      return;
    }

    if (!formData.date) {
      setError('Please select a date');
      return;
    }

    if (!isValid(formData.date)) {
      setError('Please enter a valid date');
      return;
    }

    const date = format(formData.date, 'yyyy-MM-dd');

    if (editingEntry) {
      updateMutation.mutate({
        id: editingEntry.id,
        data: date === editingEntry.date ? entryData : { ...entryData, date },
      });
    } else {
      createMutation.mutate({ ...entryData, date });
    }
  };

  const handleDelete = (entry: WorkEntry) => {
    if (window.confirm(`Are you sure you want to delete this ${entry.hours} hour entry for ${entry.client_name}?`)) {
      deleteMutation.mutate(entry.id);
    }
  };

  if (entriesLoading || clientsLoading) {
    return (
      <Box display="flex" justifyContent="center" alignItems="center" minHeight="400px">
        <CircularProgress />
      </Box>
    );
  }

  return (
    <LocalizationProvider dateAdapter={AdapterDateFns}>
      <Box>
        <Box display="flex" flexWrap="wrap" gap={2} justifyContent="space-between" alignItems="center" mb={3}>
          <Typography variant="h4">Work Entries</Typography>
          <Button
            variant="contained"
            startIcon={<AddIcon />}
            onClick={() => handleOpen()}
            disabled={clients.length === 0}
          >
            Add Work Entry
          </Button>
        </Box>

        {error && !open && (
          <Alert severity="error" sx={{ mb: 2 }} onClose={() => setError('')}>
            {error}
          </Alert>
        )}

        {info && !open && (
          <Alert severity="info" sx={{ mb: 2 }} onClose={() => setInfo('')}>
            {info}
          </Alert>
        )}

        {clients.length === 0 && allWorkEntries.length === 0 ? (
          <Paper sx={{ p: 3, textAlign: 'center' }}>
            <Typography color="text.secondary" sx={{ mb: 2 }}>
              You need to create at least one client before adding work entries.
            </Typography>
            <Button variant="contained" href="/clients">
              Create Client
            </Button>
          </Paper>
        ) : (
          <>
            <Paper sx={{ p: 2, mb: 2 }}>
              <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2} alignItems="center">
                <TextField
                  fullWidth
                  size="small"
                  label="Search work entries"
                  placeholder="Search descriptions (full-text BM25 ranked)..."
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  slotProps={{
                    input: {
                      startAdornment: (
                        <InputAdornment position="start">
                          <SearchIcon fontSize="small" />
                        </InputAdornment>
                      ),
                      endAdornment: searchQuery ? (
                        <InputAdornment position="end">
                          {searchFetching ? (
                            <CircularProgress size={16} />
                          ) : (
                            <IconButton
                              size="small"
                              aria-label="Clear search"
                              onClick={() => setSearchQuery('')}
                            >
                              <CloseIcon fontSize="small" />
                            </IconButton>
                          )}
                        </InputAdornment>
                      ) : undefined,
                    },
                  }}
                />
                {isSearching && (
                  <Chip
                    label={`${workEntries.length} ranked ${workEntries.length === 1 ? 'match' : 'matches'}`}
                    color="primary"
                    variant="outlined"
                    size="small"
                  />
                )}
              </Stack>
            </Paper>

            {pendingSuggestion && (
              <Paper sx={{ p: 2, mb: 2, border: 1, borderColor: 'primary.light' }}>
                <Stack
                  direction={{ xs: 'column', sm: 'row' }}
                  spacing={2}
                  alignItems={{ xs: 'stretch', sm: 'center' }}
                  justifyContent="space-between"
                >
                  <Box>
                    <Typography variant="subtitle2">
                      Suggested category: <strong>{pendingSuggestion.suggestion.category}</strong>{' '}
                      ({Math.round(pendingSuggestion.suggestion.confidence * 100)}% confidence,{' '}
                      {pendingSuggestion.suggestion.source})
                    </Typography>
                  </Box>
                  <Stack direction="row" spacing={1} alignItems="center" flexWrap="wrap">
                    <Button
                      size="small"
                      variant="contained"
                      startIcon={<CheckIcon />}
                      disabled={updateCategoryMutation.isPending}
                      onClick={() =>
                        handleApplyCategory(
                          pendingSuggestion.entryId,
                          pendingSuggestion.suggestion.category
                        )
                      }
                    >
                      Accept
                    </Button>
                    <FormControl size="small" sx={{ minWidth: 140 }}>
                      <InputLabel id="override-category-label">Override</InputLabel>
                      <Select
                        labelId="override-category-label"
                        label="Override"
                        value={pendingSuggestion.overrideCategory}
                        onChange={(e) =>
                          setPendingSuggestion({
                            ...pendingSuggestion,
                            overrideCategory: e.target.value as CategoryName,
                          })
                        }
                        disabled={updateCategoryMutation.isPending}
                      >
                        {CATEGORY_TAXONOMY.map((cat) => (
                          <MenuItem key={cat} value={cat}>
                            {cat}
                          </MenuItem>
                        ))}
                      </Select>
                    </FormControl>
                    <Button
                      size="small"
                      variant="outlined"
                      disabled={updateCategoryMutation.isPending}
                      onClick={() =>
                        handleApplyCategory(
                          pendingSuggestion.entryId,
                          pendingSuggestion.overrideCategory
                        )
                      }
                    >
                      Save
                    </Button>
                    <IconButton
                      size="small"
                      aria-label="Dismiss suggestion"
                      onClick={() => setPendingSuggestion(null)}
                    >
                      <CloseIcon fontSize="small" />
                    </IconButton>
                  </Stack>
                </Stack>
              </Paper>
            )}

            <Paper>
            <TableContainer>
              <Table>
                <TableHead>
                  <TableRow>
                    <TableCell>Client</TableCell>
                    <TableCell>Date</TableCell>
                    <TableCell>Hours</TableCell>
                    <TableCell>Description</TableCell>
                    <TableCell align="right">Actions</TableCell>
                  </TableRow>
                </TableHead>
                <TableBody>
                  {workEntries.length > 0 ? (
                    workEntries.map((entry: WorkEntry) => (
                      <TableRow key={entry.id}>
                        <TableCell>
                          <Typography variant="subtitle1" fontWeight="medium">
                            {entry.client_name}
                          </Typography>
                        </TableCell>
                        <TableCell>
                          <Typography variant="body2">
                            {entry.date}
                          </Typography>
                        </TableCell>
                        <TableCell>
                          <Chip 
                            label={`${entry.hours} hours`} 
                            color="primary" 
                            variant="outlined" 
                          />
                        </TableCell>
                        <TableCell>
                          {entry.category && (
                            <Chip label={entry.category} size="small" color="secondary" sx={{ mb: 0.5 }} />
                          )}
                          {entry.description ? (
                            <Typography variant="body2" color="text.secondary">
                              {entry.description}
                            </Typography>
                          ) : (
                            <Chip label="No description" size="small" variant="outlined" />
                          )}
                          {entry.summary && entry.summary !== entry.description && (
                            <Typography variant="caption" color="text.secondary" display="block" sx={{ fontStyle: 'italic' }}>
                              {entry.summary}
                            </Typography>
                          )}
                        </TableCell>
                        <TableCell align="right">
                          <Tooltip title="Auto-categorize (suggest with accept/override)">
                            <span>
                              <IconButton
                                onClick={() => handleAutoCategorize(entry)}
                                color="info"
                                size="small"
                                aria-label="Auto-categorize work entry"
                                disabled={
                                  suggestCategoryMutation.isPending &&
                                  suggestCategoryMutation.variables?.entry_id === entry.id
                                }
                              >
                                <AutoCategorizeIcon />
                              </IconButton>
                            </span>
                          </Tooltip>
                          <IconButton
                            onClick={() => {
                              setError('');
                              setInfo('');
                              categorizeMutation.mutate(entry.id);
                            }}
                            color="secondary"
                            size="small"
                            aria-label="Categorize work entry"
                            disabled={categorizeMutation.isPending && categorizeMutation.variables === entry.id}
                          >
                            <CategorizeIcon />
                          </IconButton>
                          <IconButton
                            onClick={() => handleOpen(entry)}
                            color="primary"
                            size="small"
                            aria-label="Edit work entry"
                          >
                            <EditIcon />
                          </IconButton>
                          <IconButton
                            onClick={() => handleDelete(entry)}
                            color="error"
                            size="small"
                            aria-label="Delete work entry"
                          >
                            <DeleteIcon />
                          </IconButton>
                        </TableCell>
                      </TableRow>
                    ))
                  ) : (
                    <TableRow>
                      <TableCell colSpan={5} align="center">
                        <Typography color="text.secondary" sx={{ py: 3 }}>
                          {isSearching
                            ? `No work entries matched "${searchQuery.trim()}".`
                            : 'No work entries found. Add your first work entry to get started.'}
                        </Typography>
                      </TableCell>
                    </TableRow>
                  )}
                </TableBody>
              </Table>
            </TableContainer>
          </Paper>
          </>
        )}

        <Dialog open={open} onClose={handleClose} maxWidth="sm" fullWidth>
          <DialogTitle>
            {editingEntry ? 'Edit Work Entry' : 'Add New Work Entry'}
          </DialogTitle>
          <form onSubmit={handleSubmit}>
            <DialogContent>
              {error && (
                <Alert severity="error" sx={{ mb: 1 }} onClose={() => setError('')}>
                  {error}
                </Alert>
              )}
              <FormControl fullWidth margin="dense" required>
                <InputLabel id="work-entry-client-label">Client</InputLabel>
                <Select
                  labelId="work-entry-client-label"
                  label="Client"
                  value={formData.clientId}
                  onChange={(e) => setFormData({ ...formData, clientId: Number(e.target.value) })}
                  disabled={createMutation.isPending || updateMutation.isPending}
                >
                  {editingEntry && !clients.some((client) => client.id === editingEntry.client_id) && (
                    <MenuItem key={editingEntry.client_id} value={editingEntry.client_id}>
                      {editingEntry.client_name || 'Archived client'} (#{editingEntry.client_id}) (Archived)
                    </MenuItem>
                  )}
                  {clients.map((client) => (
                    <MenuItem key={client.id} value={client.id}>
                      {client.name}{hasDuplicateClientNames ? ` (#${client.id})` : ''}
                    </MenuItem>
                  ))}
                </Select>
              </FormControl>

              <TextField
                margin="dense"
                label="Hours"
                type="number"
                fullWidth
                required
                inputProps={{ min: 0.01, max: 24, step: 0.01 }}
                value={formData.hours}
                onChange={(e) => setFormData({ ...formData, hours: e.target.value })}
                disabled={createMutation.isPending || updateMutation.isPending}
              />

              <DatePicker
                label="Date"
                value={formData.date}
                onChange={(date) => {
                  setFormData({ ...formData, date });
                  setDateEdited(true);
                }}
                slotProps={{
                  textField: {
                    fullWidth: true,
                    margin: 'dense',
                    required: !editingEntry || dateEdited,
                    helperText: editingEntry && !dateEdited && !formData.date
                      ? `Stored date: ${editingEntry.date}`
                      : undefined,
                    disabled: createMutation.isPending || updateMutation.isPending,
                  },
                }}
              />

              <TextField
                margin="dense"
                label="Description"
                fullWidth
                multiline
                rows={3}
                value={formData.description}
                onChange={(e) => setFormData({ ...formData, description: e.target.value })}
                disabled={createMutation.isPending || updateMutation.isPending}
              />
            </DialogContent>
            <DialogActions>
              <Button onClick={handleClose} disabled={createMutation.isPending || updateMutation.isPending}>
                Cancel
              </Button>
              <Button
                type="submit"
                variant="contained"
                disabled={createMutation.isPending || updateMutation.isPending}
              >
                {createMutation.isPending || updateMutation.isPending ? (
                  <CircularProgress size={24} />
                ) : (
                  editingEntry ? 'Update' : 'Create'
                )}
              </Button>
            </DialogActions>
          </form>
        </Dialog>
      </Box>
    </LocalizationProvider>
  );
};

export default WorkEntriesPage;
