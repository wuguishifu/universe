import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import { toast } from 'sonner';

import { api, expect } from './api';

export const useOverview = () =>
  useQuery({
    queryKey: ['overview'],
    queryFn: () => expect(api.overview(), 200),
    refetchInterval: 15_000,
  });

export const useRuns = () =>
  useQuery({
    queryKey: ['runs'],
    queryFn: async () => (await expect(api.runs(), 200)).runs,
    // Faster while something's running, so it's seen finishing.
    refetchInterval: ({ state }) =>
      state.data?.some(
        (run) => run.state === 'active' || run.state === 'waiting',
      )
        ? 3000
        : 15_000,
  });

export const useBackups = () =>
  useQuery({
    queryKey: ['backups'],
    queryFn: async () => (await expect(api.backups(), 200)).backups,
    refetchInterval: 30_000,
  });

export const useTables = () =>
  useQuery({
    queryKey: ['tables'],
    queryFn: () => expect(api.tables(), 200),
    refetchInterval: 60_000,
  });

export function useStartRun() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (schedule: string) =>
      expect(api.startRun({ body: { schedule } }), 202),
    onSuccess: (_result, schedule) => {
      toast.success(`Queued a ${schedule} backup`);
      return queryClient.invalidateQueries({ queryKey: ['runs'] });
    },
    onError: (error) => toast.error(error.message),
  });
}

/** The current time, updated every `intervalMs`, for relative times. */
export function useNow(intervalMs = 10_000) {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), intervalMs);
    return () => clearInterval(timer);
  }, [intervalMs]);
  return now;
}
