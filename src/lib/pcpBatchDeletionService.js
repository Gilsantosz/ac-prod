import { supabase } from '@/lib/supabaseClient';
import { sectorRuntime } from '@/lib/sectorWorkspaceRuntime.mjs';
import { createPcpBatchDeletionService } from './pcpBatchDeletion.mjs';

export const pcpBatchDeletion = createPcpBatchDeletionService(supabase, sectorRuntime);
