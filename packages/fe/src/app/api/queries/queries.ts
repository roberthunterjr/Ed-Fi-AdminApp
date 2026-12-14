import {
  AddEdorgDtoV2,
  EnvNavDto,
  GetApplicationDto,
  GetClaimsetDto,
  GetEdfiTenantDto,
  GetEdorgDto,
  GetOdsDto,
  OdsManageJobDto,
  GetOwnershipDto,
  GetOwnershipViewDto,
  GetRoleDto,
  GetSbEnvironmentDto,
  GetTeamDto,
  GetUserDto,
  GetUserTeamMembershipDto,
  GetVendorDto,
  Id,
  Ids,
  OdsRowCountsDto,
  OdsTemplateOptionDto,
  OperationResultDto,
  PostApplicationForm,
  PostClaimsetDto,
  PostEdfiTenantDto,
  PostOdsDto,
  PostOwnershipDto,
  PostRoleDto,
  PostSbEnvironmentDto,
  PostSbEnvironmentResponseDto,
  PostTeamDto,
  PostUserDto,
  PostUserTeamMembershipDto,
  PostVendorDto,
  PrivilegeCode,
  PutApplicationForm,
  PutClaimsetDto,
  PutEdfiTenantAdminApi,
  PutEdfiTenantAdminApiRegister,
  PutOwnershipDto,
  PutRoleDto,
  PutSbEnvironmentDto,
  PutSbEnvironmentMeta,
  PutTeamDto,
  PutUserDto,
  PutUserTeamMembershipDto,
  PutVendorDto,
  SbSyncQueueDto,
  SpecificIds,
  ApplicationResponseV1,
  PutOdsDto,
} from '@edanalytics/models';
import { QueryKey, UseQueryOptions, useQueries } from '@tanstack/react-query';
import kebabCase from 'kebab-case';
import path from 'path-browserify';
import { authCacheKey } from '../../helpers';
import { apiClient, methods } from '../methods';
import {
  EntityQueryBuilder,
  InvalidationTarget,
  StandardQueryKeyParams,
  queryKeyNew,
  standardPath,
} from './builder';
import { TeamOptions } from './team-options';

const baseUrl = '';

/**
 * Add optional team to query key.
 *
 * Goes at the end, which means it's easier to refresh by EdfiTenant/Ods
 * than by team (i.e., easier to refresh upon resource updates
 * than upon team ownership updates).
 *
 * Standard key schema lists all resource hierarchy levels each in
 * the format of `[names, nameId]`. The target resource uses that
 * pattern as well, but also gets a `'list'` or `'detail'` string.
 * This way you can optionally target queries at any hierarchy
 * level without refetching deeply nested queries.
 *
 * ```
 * // Example using education organizations:
 * ['edfi-tenants', 3, 'edorgs', 6, 'detail']
 *
 * // To refetch EdfiTenant 3 without refetching its EdOrgs, use these keys:
 * ['edfi-tenants', 3, 'list']
 * ['edfi-tenants', 3, 'detail']
 *
 * // Or if you do want to refetch its children:
 * ['edfi-tenants', 3]
 * ```
 */
export const teamKey = (key: QueryKey, teamId?: number | string) =>
  teamId === undefined ? key : [...key, 'team', Number(teamId)];

/**
 *
 * Construct react-query query key in standard format.
 *
 * @return {string[]} query key
 *
 * @deprecated Use `queryKeyNew()` instead.
 *
 * @example
 * `["edfi-tenants", "3", "edorgs", "6", "detail"]` // EdOrg 6 of EdfiTenant 3
 * `["edfi-tenants", "3", "edorgs", "list"]` // All EdOrgs of EdfiTenant 3
 * `["edfi-tenants", "3", "detail"]` // EdfiTenant 3
 * `["edfi-tenants", "list"]` // All-EdfiTenant query
 * `["edfi-tenants"]` // All EdfiTenants both in single- and many-item queries
 *
 * `["edfi-tenants", "3", "edorgs", "6", "detail", "teams", "9"]` // EdOrg 6 of EdfiTenant 3, in Team 9 context
 * `["edfi-tenants", "3", "edorgs", "list", "teams", "9"]` // All EdOrgs of EdfiTenant 3, in Team 9 context
 * `["edfi-tenants", "3", "detail", "teams", "9"]` // EdfiTenant 3, in Team 9 context
 * `["edfi-tenants", "teams", "9"]` // All EdfiTenants, in Team 9 context
 */
export const queryKey = (params: {
  /** CamelCase or camelCase */
  resourceName: string;
  teamId?: number | string;
  edfiTenantId?: number | string;
  /** if `undefined`, uses "list" option. If `false`, omits to yield a partial (wildcard) key */
  id?: number | string | false;
}) => {
  const kebabCaseName = kebabCase(params.resourceName).slice(1);
  const teamKey = params.teamId === undefined ? [] : ['teams', String(params.teamId)];
  const edfiTenantKey =
    params.edfiTenantId === undefined ? [] : ['edfi-tenants', String(params.edfiTenantId)];
  const idKey =
    params.id === undefined ? ['list'] : params.id === false ? [] : ['detail', String(params.id)];

  return [...edfiTenantKey, kebabCaseName + 's', ...idKey, ...teamKey];
};

export const teamUrl = (url: string, teamId?: number | string | undefined) =>
  teamId === undefined ? path.join(baseUrl, url) : path.join(baseUrl, 'teams', String(teamId), url);

export type EdfiTenantParamsType<IncludeEdfiTenant extends boolean> = IncludeEdfiTenant extends true
  ? { edfiTenantId: number | string }
  : object;

export const edorgQueries = new EntityQueryBuilder({
  name: 'Edorg',
  includeEdfiTenant: true,
  includeTeam: TeamOptions.Optional,
})
  .getOne('getOne', { ResDto: GetEdorgDto })
  .getAll('getAll', { ResDto: GetEdorgDto })
  .post('post', { ReqDto: AddEdorgDtoV2, ResDto: class Nothing {} })
  .delete('delete')
  .build();

export const odsQueries = new EntityQueryBuilder({
  name: 'Ods',
  includeEdfiTenant: true,
  includeTeam: TeamOptions.Optional,
})
  .getOne('getOne', { ResDto: GetOdsDto })
  .getAll('getAll', { ResDto: GetOdsDto })
  .post('post', {
    ReqDto: PostOdsDto,
    ResDto: GetOdsDto,
    keysToInvalidate: (params) => [
      params.standard,
      queryKey({
        resourceName: 'Edorg',
        edfiTenantId: params.edfiTenant.id,
        id: false,
      }),
    ],
  })
  .put('put', { ReqDto: PutOdsDto, ResDto: GetOdsDto })
  .delete('delete', {
    keysToInvalidate: (params) => [
      params.standard,
      queryKey({
        resourceName: 'Edorg',
        edfiTenantId: params.edfiTenant.id,
        id: false,
      }),
    ],
  })
  .getAll('rowCounts', { ResDto: OdsRowCountsDto }, (base, { odsId }: { odsId: string }) =>
    standardPath({
      edfiTenant: base.edfiTenant,
      teamId: base.teamId,
      kebabCaseName: 'ods',
      id: `${odsId}/row-count`,
    }),
  )
  .build();

const listKeyToInvalidate = (base: {
  standardQueryKeyParams: StandardQueryKeyParams;
  teamId?: number | string;
}) => [queryKeyNew({ ...base.standardQueryKeyParams, teamId: base.teamId, id: undefined })];

// Like `listKeyToInvalidate`, but for `put` specifically: also keeps the
// builder's own default key (`base.standard`, built with `id: false`), which
// matches this entity's `getOne` cache too. `put`'s mutation doesn't create a
// new id, so unlike post/delete there's an existing detail cache an edit page
// navigates back to -- dropping `base.standard` here left it stale after a
// successful edit until the default 5-minute staleTime elapsed.
const putKeysToInvalidate = (base: {
  standard: QueryKey;
  standardQueryKeyParams: StandardQueryKeyParams;
  teamId?: number | string;
}) => [base.standard, ...listKeyToInvalidate(base)];

// Teams and team memberships decide which teams the team context picker lists (useMyTeams), so
// their mutations also refresh that query. Otherwise a new team or membership only shows up in
// the picker after a reload.
const myTeamsKey: QueryKey = ['me', 'teams'];
const alsoMyTeams =
  <T>(keysToInvalidate: (base: T) => InvalidationTarget[]) =>
  (base: T) => [...keysToInvalidate(base), myTeamsKey];

// What the menu is built from: the session (useMe), the per-team/environment privilege cache, and
// each team's env-nav list (which flags certification, vendors, ODSs...). Mutations that change
// what a user may do refresh all three; otherwise an already-signed-in user keeps the old menu
// until the 90s staleTime lapses. env-nav keys are the request path, which a key prefix can't
// match, hence the predicate.
const menuStateKeys: InvalidationTarget[] = [
  ['me'],
  ['auth-cache'],
  {
    predicate: (query) =>
      typeof query.queryKey[0] === 'string' && query.queryKey[0].endsWith('/env-nav'),
  },
];
const alsoMenuState =
  <T>(keysToInvalidate: (base: T) => InvalidationTarget[]) =>
  (base: T) => [...keysToInvalidate(base), ...menuStateKeys];

export const ownershipQueries = new EntityQueryBuilder({
  name: 'Ownership',
  includeEdfiTenant: false,
  includeTeam: TeamOptions.Optional,
})
  .getOne('getOne', { ResDto: GetOwnershipDto })
  .getAll('getAll', { ResDto: GetOwnershipViewDto })
  .put('put', {
    ReqDto: PutOwnershipDto,
    ResDto: GetOwnershipDto,
    keysToInvalidate: alsoMenuState(putKeysToInvalidate),
  })
  .post('post', {
    ReqDto: PostOwnershipDto,
    ResDto: GetOwnershipDto,
    keysToInvalidate: alsoMenuState(listKeyToInvalidate),
  })
  .delete('delete', { keysToInvalidate: alsoMenuState(listKeyToInvalidate) })
  .build();

export const roleQueries = new EntityQueryBuilder({
  name: 'Role',
  includeEdfiTenant: false,
  includeTeam: TeamOptions.Optional,
})
  .getOne('getOne', { ResDto: GetRoleDto })
  .getAll('getAll', { ResDto: GetRoleDto })
  .put('put', {
    ReqDto: PutRoleDto,
    ResDto: GetRoleDto,
    keysToInvalidate: alsoMenuState(putKeysToInvalidate),
  })
  .post('post', { ReqDto: PostRoleDto, ResDto: GetRoleDto })
  .delete('delete', {
    keysToInvalidate: (params) => [
      ...menuStateKeys,
      params.standard,
      queryKey({
        resourceName: 'UserTeamMembership',
        id: false,
      }),
      queryKey({
        resourceName: 'User',
        id: false,
      }),
      queryKey({
        resourceName: 'Ownership',
        id: false,
      }),
    ],
  })
  .delete(
    'deleteForce',
    {
      keysToInvalidate: (params) => [
        ...menuStateKeys,
        params.standard,
        queryKey({
          resourceName: 'UserTeamMembership',
          id: false,
        }),
        queryKey({
          resourceName: 'User',
          id: false,
        }),
        queryKey({
          resourceName: 'Ownership',
          id: false,
        }),
      ],
    },
    (base) => `${baseUrl}/roles/${base.id}?force=true`,
  )
  .build();

export const sbEnvironmentQueriesGlobal = new EntityQueryBuilder({
  name: 'SbEnvironment',
  includeEdfiTenant: false,
  includeTeam: TeamOptions.Optional,
})
  .getOne('getOne', { ResDto: GetSbEnvironmentDto })
  .getAll('getAll', { ResDto: GetSbEnvironmentDto })
  .put('put', { ReqDto: PutSbEnvironmentDto, ResDto: GetSbEnvironmentDto })
  .put(
    'registerMeta',
    { ReqDto: PutSbEnvironmentMeta, ResDto: GetSbEnvironmentDto },
    (base) => `${baseUrl}/sb-environments/${base.entity.id}/meta-arn`,
  )
  .post('post', { ReqDto: PostSbEnvironmentDto, ResDto: PostSbEnvironmentResponseDto })
  .delete('delete', {
    keysToInvalidate: (params) => [
      params.standard,
      queryKeyNew({
        kebabCaseName: 'ownership',
        id: false,
      }),
    ],
  })
  .put(
    'refreshResources',
    {
      ReqDto: Id,
      ResDto: SbSyncQueueDto,
      keysToInvalidate: (params) => [
        ['sb-sync-queues'],
        queryKeyNew({
          ...params.standardQueryKeyParams,
          pathOverride: undefined,
        }),
        // Invalidate all tenant-scoped queries (ODS, EdOrgs, etc.) since any
        // tenant in this environment may have been updated by the sync.
        ['edfi-tenants'],
      ],
    },
    (base) => `${baseUrl}/sb-environments/${base.entity.id}/refresh-resources`,
  )
  .put(
    'reloadTenants',
    { ReqDto: Id, ResDto: OperationResultDto },
    (base) => `${baseUrl}/sb-environments/${base.entity.id}/reload-tenants`,
  )
  .build();

export const sbEnvironmentQueries = new EntityQueryBuilder({
  name: 'SbEnvironment',
  includeEdfiTenant: false,
  includeTeam: TeamOptions.Optional,
})
  .getOne('getOne', { ResDto: GetSbEnvironmentDto })
  .getAll('getAll', { ResDto: GetSbEnvironmentDto })
  .put('put', { ReqDto: PutSbEnvironmentDto, ResDto: GetSbEnvironmentDto })
  .put('registerMeta', { ReqDto: PutSbEnvironmentMeta, ResDto: GetSbEnvironmentDto })
  .post('post', { ReqDto: PostSbEnvironmentDto, ResDto: PostSbEnvironmentResponseDto })
  .post(
    'checkEdFiVersionAndTenantMode',
    { ReqDto: Object, ResDto: Object },
    () => `${baseUrl}/sb-environments/checkEdFiVersionAndTenantMode`,
  )
  .post(
    'validateAdminApiUrl',
    { ReqDto: Object, ResDto: Object },
    () => `${baseUrl}/sb-environments/validateAdminApiUrl`,
  )
  .delete('delete')
  .build();

export const odsTemplateQueries = new EntityQueryBuilder({
  name: 'OdsTemplate',
  includeEdfiTenant: false,
  includeTeam: TeamOptions.Required,
  includeSbEnvironment: true,
})
  .getAll('getAll', { ResDto: OdsTemplateOptionDto })
  .build();

export const edfiTenantQueriesGlobal = new EntityQueryBuilder({
  name: 'EdfiTenant',
  includeEdfiTenant: false,
  includeTeam: TeamOptions.Never,
  includeSbEnvironment: true,
})
  .getOne('getOne', { ResDto: GetEdfiTenantDto })
  .getAll('getAll', { ResDto: GetEdfiTenantDto })
  .post('post', { ReqDto: PostEdfiTenantDto, ResDto: GetEdfiTenantDto })
  .put(
    'v2Keygen',
    { ReqDto: Id, ResDto: OperationResultDto },
    (base) =>
      `${baseUrl}/sb-environments/${base.sbEnvironmentId}/edfi-tenants/${base.entity.id}/admin-api-v2-keygen`,
  )
  .put(
    'registerApiManual',
    { ReqDto: PutEdfiTenantAdminApi, ResDto: OperationResultDto },
    (base) =>
      `${baseUrl}/sb-environments/${base.sbEnvironmentId}/edfi-tenants/${base.entity.id}/update-admin-api`,
  )
  .put(
    'registerApiAuto',
    { ReqDto: PutEdfiTenantAdminApiRegister, ResDto: OperationResultDto },
    (base) =>
      `${baseUrl}/sb-environments/${base.sbEnvironmentId}/edfi-tenants/${base.entity.id}/register-admin-api`,
  )
  .put(
    'refreshResources',
    {
      ReqDto: Id,
      ResDto: SbSyncQueueDto,
      keysToInvalidate: (params) => [
        ['sb-sync-queues'],
        // Invalidate ODS and EdOrg caches for this specific tenant so the UI
        // reflects the completed sync immediately without needing a page reload.
        queryKeyNew({
          kebabCaseName: 'ods',
          edfiTenant: params.entity as unknown as GetEdfiTenantDto,
          id: false,
        }),
        queryKeyNew({
          kebabCaseName: 'edorg',
          edfiTenant: params.entity as unknown as GetEdfiTenantDto,
          id: false,
        }),
      ],
    },
    (base) =>
      `${baseUrl}/sb-environments/${base.sbEnvironmentId}/edfi-tenants/${base.entity.id}/refresh-resources`,
  )
  .put(
    'checkConnection',
    { ReqDto: Id, ResDto: OperationResultDto },
    (base) =>
      `${baseUrl}/sb-environments/${base.sbEnvironmentId}/edfi-tenants/${base.entity.id}/check-admin-api`,
  )
  .delete('delete')
  .build();

export const edfiTenantQueries = new EntityQueryBuilder({
  name: 'EdfiTenant',
  includeEdfiTenant: false,
  includeTeam: TeamOptions.Required,
  includeSbEnvironment: true,
})
  .getOne('getOne', { ResDto: GetEdfiTenantDto })
  .getAll('getAll', { ResDto: GetEdfiTenantDto })
  .post('post', { ReqDto: PostEdfiTenantDto, ResDto: GetEdfiTenantDto })
  .delete('delete')
  .build();

// Reproduces the corresponding entity's own `getAll` key (id: undefined -> 'list'),
// so a put/post/delete's default invalidation actually matches the list query
// it's meant to refresh, instead of a mismatched literal key. See applicationQueriesV1's
// `put` above for the original instance of this pattern.
export const teamQueries = new EntityQueryBuilder({
  name: 'Team',
  includeEdfiTenant: false,
  includeTeam: TeamOptions.Never,
})
  .getOne('getOne', { ResDto: GetTeamDto })
  .getAll('getAll', { ResDto: GetTeamDto })
  .put('put', {
    ReqDto: PutTeamDto,
    ResDto: GetTeamDto,
    keysToInvalidate: alsoMyTeams(putKeysToInvalidate),
  })
  .post('post', {
    ReqDto: PostTeamDto,
    ResDto: GetTeamDto,
    keysToInvalidate: alsoMyTeams(listKeyToInvalidate),
  })
  .getAll(
    'navSearchList',
    { ResDto: EnvNavDto },
    (base, extras: { teamId: number }) => `${baseUrl}/teams/${extras.teamId}/env-nav`,
  )
  .delete('delete', { keysToInvalidate: alsoMyTeams(listKeyToInvalidate) })
  .build();

export const userQueries = new EntityQueryBuilder({
  name: 'User',
  includeEdfiTenant: false,
  includeTeam: TeamOptions.Optional,
})
  .getOne('getOne', { ResDto: GetUserDto })
  .getAll('getAll', { ResDto: GetUserDto })
  .put('put', {
    ReqDto: PutUserDto,
    ResDto: GetUserDto,
    keysToInvalidate: alsoMenuState(putKeysToInvalidate),
  })
  .post('post', { ReqDto: PostUserDto, ResDto: GetUserDto, keysToInvalidate: listKeyToInvalidate })
  .delete('delete', { keysToInvalidate: listKeyToInvalidate })
  .build();

export const userTeamMembershipQueries = new EntityQueryBuilder({
  name: 'UserTeamMembership',
  includeEdfiTenant: false,
  includeTeam: TeamOptions.Optional,
})
  .getOne('getOne', { ResDto: GetUserTeamMembershipDto })
  .getAll('getAll', { ResDto: GetUserTeamMembershipDto })
  .put('put', {
    ReqDto: PutUserTeamMembershipDto,
    ResDto: GetUserTeamMembershipDto,
    keysToInvalidate: alsoMenuState(alsoMyTeams(putKeysToInvalidate)),
  })
  .post('post', {
    ReqDto: PostUserTeamMembershipDto,
    ResDto: GetUserTeamMembershipDto,
    keysToInvalidate: alsoMenuState(alsoMyTeams(listKeyToInvalidate)),
  })
  .delete('delete', { keysToInvalidate: alsoMenuState(alsoMyTeams(listKeyToInvalidate)) })
  .build();

export const vendorQueriesV1 = new EntityQueryBuilder({
  name: 'Vendor',
  adminApi: true,
  includeEdfiTenant: true,
  includeTeam: TeamOptions.Required,
})
  .getOne('getOne', { ResDto: GetVendorDto })
  .getAll('getAll', { ResDto: GetVendorDto })
  .put('put', { ResDto: GetVendorDto, ReqDto: PutVendorDto, keysToInvalidate: putKeysToInvalidate })
  .post('post', {
    ResDto: GetVendorDto,
    ReqDto: PostVendorDto,
    keysToInvalidate: listKeyToInvalidate,
  })
  .delete('delete', { keysToInvalidate: listKeyToInvalidate })
  .build();

export const applicationQueriesV1 = new EntityQueryBuilder({
  name: 'Application',
  adminApi: true,
  includeEdfiTenant: true,
  includeTeam: TeamOptions.Required,
})
  .getOne('getOne', { ResDto: GetApplicationDto })
  .getAll('getAll', { ResDto: GetApplicationDto })
  .put('put', {
    ResDto: GetApplicationDto,
    ReqDto: PutApplicationForm,
    keysToInvalidate: (params) => [
      params.standard,
      queryKeyNew({
        ...params.standardQueryKeyParams,
        kebabCaseName: 'claimset',
        id: false,
      }),
    ],
  })
  .put(
    'resetCredential',
    { ResDto: undefined as unknown as ApplicationResponseV1, ReqDto: Id },
    (base) =>
      standardPath({
        edfiTenant: base.edfiTenant,
        teamId: base.teamId,
        kebabCaseName: 'application',
        adminApi: true,
        id: `${base.entity.id}/reset-credential`,
      }),
  )
  .post('post', {
    ResDto: undefined as unknown as ApplicationResponseV1,
    ReqDto: PostApplicationForm,
  })
  .delete('delete')
  .build();

export const claimsetQueriesV1 = new EntityQueryBuilder({
  name: 'Claimset',
  adminApi: true,
  includeEdfiTenant: true,
  includeTeam: TeamOptions.Required,
})
  .getOne('getOne', { ResDto: GetClaimsetDto })
  .getAll('getAll', { ResDto: GetClaimsetDto })
  .put('put', {
    ResDto: GetClaimsetDto,
    ReqDto: PutClaimsetDto,
    keysToInvalidate: putKeysToInvalidate,
  })
  .post('post', {
    ResDto: GetClaimsetDto,
    ReqDto: PostClaimsetDto,
    keysToInvalidate: listKeyToInvalidate,
  })
  .delete('delete', { keysToInvalidate: listKeyToInvalidate })
  .build();

export const sbSyncQueueQueries = new EntityQueryBuilder({
  name: 'SbSyncQueue',
  includeSbEnvironment: false,
  includeEdfiTenant: false,
  includeTeam: TeamOptions.Never,
})
  .getOne('getOne', { ResDto: SbSyncQueueDto })
  .build();

/**
 * Team-scoped read of one `ods-manage` job (a datastore create/delete tracked from Admin API).
 * Hand-written rather than built with `EntityQueryBuilder` because the path is not an entity
 * path. Pass `refetchInterval` to poll.
 */
export const odsManageJobQueries = {
  getOne: (params: {
    teamId: number | string;
    edfiTenantId: number | string;
    operation: string;
    jobId: string;
    refetchInterval?: UseQueryOptions<OdsManageJobDto>['refetchInterval'];
  }): UseQueryOptions<OdsManageJobDto> => ({
    queryKey: [
      'teams',
      String(params.teamId),
      'edfi-tenants',
      String(params.edfiTenantId),
      'ods-manage-jobs',
      params.operation,
      params.jobId,
    ],
    queryFn: () =>
      methods.getOne(
        `teams/${params.teamId}/edfi-tenants/${params.edfiTenantId}/odss/jobs/${params.operation}/${params.jobId}`,
        OdsManageJobDto,
      ),
    refetchInterval: params.refetchInterval,
    // A 404 means "not found or not allowed", which will not change by retrying.
    retry: false,
  }),
};

export const privilegeSelector = (res: SpecificIds | true | false) => {
  return Array.isArray(res) ? new Set(res) : res;
};

export function usePrivilegeCache<
  ConfigType extends {
    privilege: PrivilegeCode;
    teamId?: string | number;
    edfiTenantId?: string | number;
    sbEnvironmentId?: string | number;
  },
>(config: ConfigType[]) {
  const wholeCache = usePrivilegeCacheQueryNew(config.map((c) => ({ ...c, privilege: undefined })));
  return wholeCache.map((cache, i) => {
    const data = cache.data?.[config[i].privilege];
    return {
      ...cache,
      data,
    };
  });
}

export type FeAuthCache = Partial<Record<PrivilegeCode, Ids>>;
export const authCachArraysToSets = (res: FeAuthCache) => {
  const d: FeAuthCache = res;
  Object.keys(d).forEach((key) => {
    const v = d[key as PrivilegeCode];
    if (Array.isArray(v)) {
      d[key as PrivilegeCode] = new Set(v);
    }
  });
  return d;
};
export function usePrivilegeCacheQueryNew<
  ConfigType extends {
    teamId?: string | number;
    edfiTenantId?: string | number;
    sbEnvironmentId?: string | number;
  },
>(config: ConfigType[]) {
  return useQueries({
    queries: config.map((c): UseQueryOptions<FeAuthCache> => {
      return {
        staleTime: 90 * 1000,
        notifyOnChangeProps: ['data' as const, 'isLoading' as const, 'error' as const],
        queryKey: authCacheKey(c),
        select: authCachArraysToSets,
        queryFn: () => {
          const queryParams = new URLSearchParams();
          if (c.edfiTenantId !== undefined) {
            queryParams.set('edfiTenantId', String(c.edfiTenantId));
          }
          if (c.sbEnvironmentId !== undefined) {
            queryParams.set('sbEnvironmentId', String(c.sbEnvironmentId));
          }
          const query = queryParams.toString();
          return apiClient.get(
            `/auth/cache${c.teamId !== undefined ? `/${c.teamId}` : ''}${
              query === '' ? '' : `?${query}`
            }`,
          );
        },
      };
    }),
  });
}
