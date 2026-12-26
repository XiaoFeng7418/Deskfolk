import type {ProjectDashboardData} from '../shared/types';

type Project = Pick<ProjectDashboardData['projects'][number], 'name' | 'path' | 'state' | 'workingSessionCount'>;
export type ProjectFilter = 'all' | 'pending' | 'working' | 'issues';

function normalize(value: string) {
  return value.toLowerCase().replaceAll('\\', '/');
}

export function filterProjects<T extends Project>(projects: readonly T[], filter: ProjectFilter, search: string): T[] {
  const needle = normalize(search.trim());
  return projects.filter(project => {
    const {state, workingSessionCount, name, path} = project;
    if (filter === 'pending' && state !== 'asking' && state !== 'approval') return false;
    // A waiting session takes precedence in the badge, even when a sibling is working.
    if (filter === 'working' && workingSessionCount === 0) return false;
    if (filter === 'issues' && state !== 'failed' && state !== 'quota_exhausted') return false;
    return !needle || normalize(name).includes(needle) || normalize(path ?? '').includes(needle);
  });
}
