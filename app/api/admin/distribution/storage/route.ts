import {NextRequest,NextResponse} from 'next/server';
import {requireAdmin} from '@/server/middleware/authenticate';
import {inventoryDistributionStorage} from '@/server/services/distribution-storage-inventory';
import {zeroMediaInventory} from '@/server/services/distribution-zero-media-inventory';
import {workspaceLifecycleInventory} from '@/server/services/distribution-workspace-lifecycle';
export const runtime='nodejs';
export const dynamic='force-dynamic';
export async function GET(req:NextRequest){
 const auth=await requireAdmin(req);if(auth instanceof NextResponse)return auth;
 try{return NextResponse.json({...inventoryDistributionStorage(),zeroMedia:zeroMediaInventory(),workspace:workspaceLifecycleInventory(false)},{headers:{'Cache-Control':'no-store'}});}
 catch{return NextResponse.json({error:'STORAGE_INVENTORY_UNAVAILABLE'},{status:503,headers:{'Cache-Control':'no-store'}});}
}