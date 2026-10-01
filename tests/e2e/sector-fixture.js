// Isolated browser fixtures only. These routes intercept all Supabase requests.
export const browserSectorId='aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa';
export function sectorFixture(path, cell={id:'cell-cut',name:'Corte'}) {
 const sector={id:browserSectorId,name:'LSM',active:true,updated_at:'test-revision-1',cells:[{...cell,active:true}],operators:[],profile_ids:[],operator_ids:[]};
 if(path.endsWith('/rpc/list_sectors_v1')) return [sector];
 if(path.endsWith('/rpc/get_sector_access_status_v1')) return {enforced:true,can_manage:false};
 if(path.endsWith('/rpc/get_active_sector_context_v1')) return sector;
 if(path.endsWith('/rpc/get_workspace_release_v1')) return {version:1,scoped_relations:[]};
 return undefined;
}
