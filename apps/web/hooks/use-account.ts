"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { NotificationCategoryPrefs } from "@fog-mode/shared";
import { getApi } from "@/services/api";
import type { AccountView, HttpApi } from "@/services/http-api";
import { useSession } from "@/lib/auth/use-session";

async function live(): Promise<HttpApi> {
  const api = await getApi();
  if (!("getAccount" in api)) throw new Error("Accounts need the live Fog Mode API.");
  return api as HttpApi;
}

export function useAccount() {
  const session = useSession();
  const userId = session.status === "signedIn" ? session.user.userId : null;
  return useQuery({
    queryKey: ["live", "account", userId],
    queryFn: async () => (await live()).getAccount(),
    enabled: Boolean(userId),
    // While SNS waits for the confirmation click, look every 10 s.
    refetchInterval: (q) => {
      const s = (q.state.data as AccountView | undefined)?.emailAlerts;
      return s?.status === "PENDING_CONFIRMATION" || s?.lastTest?.status === "QUEUED" ? 10_000 : false;
    },
  });
}

function useAccountMutation<T>(fn: (api: HttpApi, arg: T) => Promise<AccountView | void>) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: async (arg: T) => fn(await live(), arg),
    onSuccess: (data) => {
      if (data) client.setQueriesData({ queryKey: ["live", "account"] }, data);
      void client.invalidateQueries({ queryKey: ["live", "account"] });
    },
  });
}

export const useSavePreferences = () => useAccountMutation<NotificationCategoryPrefs>((api, p) => api.savePreferences(p));
export const useEnableEmailAlerts = () => useAccountMutation<void>((api) => api.enableEmailAlerts());
export const useDisableEmailAlerts = () => useAccountMutation<void>((api) => api.disableEmailAlerts());
export const useSendTestEmail = () => useAccountMutation<void>((api) => api.sendTestEmail());
