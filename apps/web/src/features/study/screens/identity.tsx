import { useQuery } from '@tanstack/react-query';
import { useStudyApi } from '../api/provider';
import { SystemScreen } from './system';

export function IdentityNotice() {
  const api = useStudyApi();
  const about = useQuery({ queryKey: ['study', 'about'], queryFn: () => api.getAbout(), retry: false });
  return <SystemScreen state="identity" contact={about.data?.contact.email} />;
}
