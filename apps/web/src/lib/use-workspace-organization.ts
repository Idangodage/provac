"use client";

import { useEffect, useMemo } from "react";

import { useOrganization } from "./organization-context";
import { trpc } from "./trpc";

/** Resolve persisted workspace selection against the user's current memberships. */
export function useWorkspaceOrganization() {
  const { organizationId, setOrganizationId, isHydrated, isSigningOut } = useOrganization();
  const query = trpc.user.getOrganizations.useQuery(undefined, { staleTime: 60_000, retry: 1 });
  const organizations = useMemo(() => query.data ?? [], [query.data]);
  const organization = organizations.find((entry) => entry.id === organizationId);

  useEffect(() => {
    if (!isHydrated || !query.isSuccess || isSigningOut) return;
    if (!organization && organizations.length) setOrganizationId(organizations[0]!.id);
    else if (!organizations.length && organizationId) setOrganizationId(null);
  }, [isHydrated, query.isSuccess, organization, organizations, organizationId, setOrganizationId, isSigningOut]);

  return { organizationId, organization, organizations, setOrganizationId, isLoading: !isHydrated || query.isPending || (organizations.length > 0 && !organization), isReady: isHydrated && !isSigningOut && Boolean(organization), error: query.error, refetch: query.refetch };
}
