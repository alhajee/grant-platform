'use client';

import { useCallback, useMemo, useRef, useState } from 'react';
import { CredentialsDialog } from '@/components/credentials-dialog';
import { createColumnHelper } from '@tanstack/react-table';
import { KeyRoundIcon, MoreHorizontalIcon, PencilIcon, PlusIcon, Trash2Icon, UserRoundCogIcon } from 'lucide-react';
import { DeleteUserDialog, type DeletableUser } from '@/components/delete-user-dialog';
import { DataTable } from '@/components/data-table';
import { DataTableColumnHeader } from '@/components/data-table-column-header';
import type { DataTableFeatures } from '@/components/data-table-features';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Badge } from '@/components/ui/badge';
import { DepartmentArt } from '@/components/ubec/department-art';
import { RoleWithArt } from '@/components/role-art';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { DropdownMenu, DropdownMenuContent, DropdownMenuGroup, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { Field, FieldContent, FieldDescription, FieldError, FieldGroup, FieldLabel } from '@/components/ui/field';
import { Input } from '@/components/ui/input';
import { NativeSelect, NativeSelectOption } from '@/components/ui/native-select';
import { Spinner } from '@/components/ui/spinner';
import { Switch } from '@/components/ui/switch';
import { stateCodes, stateDisplayName, subebDisplayName } from '@/lib/state-names';
import { subebDepartmentName, subebDepartments, supportDepartments } from '@/lib/subeb-departments';
import { departmentLabel as departmentName, ubecRoleDepartments, ubecRoleList, ubecRoles } from '@/lib/ubec';
import { toast } from 'sonner';
import { DepartmentCheckboxes } from '@/components/department-checkboxes';
import { accessLabel, tokenDepartment } from '@/lib/component-access';
import { isUbecEmail, maxRoleTitleLength, roleTitleRequiredError, ubecEmailDomain, ubecEmailError } from '@/lib/officer-title';

export type AdminManagedUser = { id:number; name:string; roleTitle?:string; email:string; role:string; department:string|null; departments:string[]; stateCode:string; active:boolean; canCreatePlan:boolean; canManageSchools:boolean; isBeapChair:boolean; /** UBEC241: a UBEC Director who also holds the UBEC BEAP Chair duty */ isUbecBeapChair?:boolean; /** UBEC275: the state a UBEC State Coordinator reads */ coordinatorState?:string|null };
type Form = Omit<AdminManagedUser, 'id'>;
const helper = createColumnHelper<DataTableFeatures, AdminManagedUser>();
const blank = (stateCode:string):Form => ({ name:'', roleTitle:'', email:'', role:stateCode === 'UBEC' ? ubecRoles.officer : 'Data Entry Staff', department:'', departments:[], stateCode, active:true, canCreatePlan:false, canManageSchools:false, isBeapChair:false, isUbecBeapChair:false, coordinatorState:null });

const workspaceName = (stateCode:string) => stateCode === 'UBEC' ? 'UBEC' : subebDisplayName(stateCode);
const roleNeedsDepartment = (role:string) => ['Data Entry Staff','Director'].includes(role) || ubecRoleDepartments(role).length > 0;
const departmentNames = (user:AdminManagedUser) => [...new Set((user.departments ?? []).map(value => user.stateCode === 'UBEC' ? departmentName(value) : subebDepartmentName(tokenDepartment(value))))];
const NO_DEPARTMENT = 'No department', CHAIR = 'BEAP Chair';
// Facet filters receive the selected values; a row matches when it has any of them.
const anyOf = (values:string[]) => (selected:unknown) => !Array.isArray(selected) || !selected.length || values.some(value => selected.includes(value));
const roleValues = (user:AdminManagedUser) => user.isBeapChair || user.isUbecBeapChair ? [user.role, CHAIR] : [user.role];
const departmentValues = (user:AdminManagedUser) => departmentNames(user).length ? departmentNames(user) : [NO_DEPARTMENT];
const statusValue = (user:AdminManagedUser) => user.active ? 'active' : 'inactive';
function facetOptions(users:AdminManagedUser[], values:(user:AdminManagedUser)=>string[], label:(value:string)=>string = value => value) {
  const counts = new Map<string, number>();
  for (const user of users) for (const value of new Set(values(user))) counts.set(value, (counts.get(value) ?? 0) + 1);
  return [...counts].map(([value, count]) => ({ value, label: label(value), count })).sort((a, b) => a.label.localeCompare(b.label));
}
const departmentLabel = (user:AdminManagedUser) => user.coordinatorState ? stateDisplayName(user.coordinatorState) : user.stateCode !== 'UBEC' && subebDepartments.every(d => user.departments?.includes(d.id)) ? ['All departments', ...supportDepartments.filter(d => user.departments?.includes(d.id)).map(d => d.name)].join(', ') : user.stateCode !== 'UBEC' && user.departments?.length ? accessLabel(user.departments) : user.departments?.length ? user.departments.map(value => user.stateCode === 'UBEC' ? departmentName(value) : subebDepartmentName(value)).join(', ') : '—';

export function AdminUsers({users,busy,onSwitch,onChanged}:{users:AdminManagedUser[];busy:number|null;onSwitch:(id:number)=>Promise<void>|void;onChanged:()=>Promise<void>|void}) {
  const workspaces = useMemo(() => [...new Set(users.map(user=>user.stateCode))].sort((a,b)=>a === 'UBEC' ? -1 : b === 'UBEC' ? 1 : workspaceName(a).localeCompare(workspaceName(b))), [users]);
  const initialWorkspace = workspaces[0] ?? 'UBEC';
  const [editing,setEditing] = useState<AdminManagedUser|'new'|null>(null);
  const [form,setForm] = useState<Form>(blank(initialWorkspace));
  const [reset,setReset] = useState<AdminManagedUser|null>(null);
  const [deleting,setDeleting] = useState<DeletableUser|null>(null);
  const [credentials,setCredentials] = useState<{email:string;password:string}|null>(null);
  const [saving,setSaving] = useState(false),[formError,setFormError] = useState('');
  const pending = useRef(false);

  const open = useCallback((user:AdminManagedUser|'new') => {
    setEditing(user);
    setForm(user === 'new' ? blank(initialWorkspace) : {...user,roleTitle:user.roleTitle ?? '',isUbecBeapChair:!!user.isUbecBeapChair,coordinatorState:user.coordinatorState ?? null,department:user.department ?? '',departments:user.departments ?? (user.department ? [user.department] : [])});
    setFormError('');
  },[initialWorkspace]);
  const changeWorkspace = (stateCode:string) => setForm(blank(stateCode));
  const changeRole = (role:string) => setForm(current=>({...current,role,department:'',departments:[],isBeapChair:false,isUbecBeapChair:false,coordinatorState:null,canCreatePlan:false,canManageSchools:false}));

  async function save(passwordReset=false) {
    if (pending.current || (!editing && !reset)) return;
    pending.current=true; setSaving(true); setFormError('');
    const email = passwordReset ? reset!.email : form.email;
    // New Assessment Officers use a UBEC email (UBEC150).
    if (!passwordReset && editing === 'new' && form.role === ubecRoles.officer && !isUbecEmail(form.email)) { setFormError(ubecEmailError); pending.current=false; setSaving(false); return; }
    // UBEC240: a new officer's role name is typed (no automatic number).
    if (!passwordReset && editing === 'new' && form.role === ubecRoles.officer && (form.roleTitle ?? '').trim().length < 2) { setFormError(roleTitleRequiredError); pending.current=false; setSaving(false); return; }
    if (!passwordReset && form.role === ubecRoles.coordinator && !form.coordinatorState) { setFormError('Choose the state this State Coordinator covers'); pending.current=false; setSaving(false); return; }
    try {
      // An edit cannot change the email and the API refuses fields it does not take, so it is left out (undefined is not sent).
      const body = passwordReset ? {id:reset!.id,action:'reset_password'} : {...form,department:form.departments[0] || null,...(editing === 'new' ? {} : {email:undefined,id:(editing as AdminManagedUser).id})};
      const response = await fetch('/api/admin/users',{method:editing === 'new' && !passwordReset ? 'POST' : 'PATCH',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)});
      const result = await response.json() as {error?:string;password?:string};
      if (!response.ok) throw Error(result.error || 'Unable to save this user');
      setEditing(null); setReset(null);
      if (result.password) setCredentials({email,password:result.password});
      toast.success(passwordReset ? 'Password reset' : editing === 'new' ? 'User added' : 'User updated');
      await onChanged();
    } catch (cause) { setFormError(cause instanceof Error ? cause.message : 'Unable to save changes'); }
    finally { pending.current=false; setSaving(false); }
  }

  const facets = useMemo(()=>[
    {column:'role',title:'Role',options:facetOptions(users,roleValues)},
    {column:'stateCode',title:'Workspace',options:facetOptions(users,user=>[user.stateCode],workspaceName)},
    {column:'department',title:'Department',options:facetOptions(users,departmentValues)},
    {column:'active',title:'Status',options:facetOptions(users,user=>[statusValue(user)],value=>value==='active'?'Active':'Inactive')},
  ],[users]);
  const columns = useMemo(()=>helper.columns([
    helper.accessor('name',{enableHiding:false,header:({column})=><DataTableColumnHeader column={column} title="User"/>,filterFn:(row,_id,value)=>[row.original.name,row.original.email,row.original.role,workspaceName(row.original.stateCode),departmentLabel(row.original)].join(' ').toLowerCase().includes(String(value).toLowerCase()),cell:({row})=><div><p className="font-medium">{row.original.roleTitle ? `${row.original.roleTitle} (${row.original.name})` : row.original.name}</p><p className="text-xs text-muted-foreground">{row.original.email}</p></div>}),
    helper.accessor('role',{filterFn:(row,_id,value)=>anyOf(roleValues(row.original))(value),header:({column})=><DataTableColumnHeader column={column} title="Role"/>,cell:({row})=><div className="flex flex-wrap items-center gap-2"><RoleWithArt role={row.original.role}/>{(row.original.isBeapChair||row.original.isUbecBeapChair)&&<Badge variant="secondary" className="chair-badge"><DepartmentArt department="chair" className="department-art-xs"/>BEAP Chair</Badge>}</div>}),
    helper.accessor('stateCode',{filterFn:(row,_id,value)=>anyOf([row.original.stateCode])(value),header:({column})=><DataTableColumnHeader column={column} title="Workspace"/>,cell:info=>workspaceName(info.getValue())}),
    helper.accessor('department',{filterFn:(row,_id,value)=>anyOf(departmentValues(row.original))(value),header:({column})=><DataTableColumnHeader column={column} title="Department"/>,cell:({row})=>departmentLabel(row.original)}),
    helper.accessor('active',{filterFn:(row,_id,value)=>anyOf([statusValue(row.original)])(value),header:({column})=><DataTableColumnHeader column={column} title="Status"/>,cell:info=><Badge variant={info.getValue()?'secondary':'outline'}>{info.getValue()?'Active':'Inactive'}</Badge>}),
    helper.display({id:'actions',enableHiding:false,header:'',cell:({row})=><div className="flex justify-end"><DropdownMenu modal={false}><DropdownMenuTrigger asChild><Button variant="ghost" size="icon-sm" aria-label={`Manage ${row.original.name}`}><MoreHorizontalIcon/></Button></DropdownMenuTrigger><DropdownMenuContent align="end"><DropdownMenuGroup><DropdownMenuItem onSelect={()=>open(row.original)}><PencilIcon/>Edit user</DropdownMenuItem><DropdownMenuItem onSelect={()=>{setReset(row.original);setFormError('');}}><KeyRoundIcon/>Reset password</DropdownMenuItem><DropdownMenuSeparator/><DropdownMenuItem disabled={!row.original.active||busy!==null} onSelect={()=>void onSwitch(row.original.id)}><UserRoundCogIcon/>{busy===row.original.id?'Switching…':'Act as user'}</DropdownMenuItem><DropdownMenuSeparator/><DropdownMenuItem variant="destructive" onSelect={()=>setDeleting(row.original)}><Trash2Icon/>Delete user</DropdownMenuItem></DropdownMenuGroup></DropdownMenuContent></DropdownMenu></div>}),
  ]),[busy,onSwitch,open]);

  const isUbec = form.stateCode === 'UBEC', isOfficer = isUbec && form.role === ubecRoles.officer;
  const departments = isUbec ? ubecRoleDepartments(form.role) : subebDepartments;
  return <div className="flex flex-col gap-4">
    <div className="flex flex-wrap items-start justify-between gap-4"><div><h2 className="text-lg font-semibold">Manage users</h2></div><Button onClick={()=>open('new')} disabled={!workspaces.length}><PlusIcon data-icon="inline-start"/>Add user</Button></div>
    <DataTable data={users} columns={columns} searchPlaceholder="Search users…" itemLabel="users" columnLabels={{role:'Role',stateCode:'Workspace',department:'Department',active:'Status'}} facets={facets} persistKey="admin-users" />
    <Dialog open={Boolean(editing)} onOpenChange={openState=>{if(!openState&&!saving)setEditing(null);}}><DialogContent aria-describedby={undefined} className="max-h-[calc(100dvh-2rem)] overflow-y-auto" showCloseButton={!saving}><DialogHeader><DialogTitle>{editing==='new'?'Add user':'Edit user'}</DialogTitle></DialogHeader><form onSubmit={event=>{event.preventDefault();void save();}}><FieldGroup className="gap-4">
      <Field><FieldLabel htmlFor="admin-user-workspace">Workspace</FieldLabel><NativeSelect id="admin-user-workspace" required disabled={saving||editing!=='new'} value={form.stateCode} onChange={event=>changeWorkspace(event.target.value)}>{workspaces.map(code=><NativeSelectOption key={code} value={code}>{workspaceName(code)}</NativeSelectOption>)}</NativeSelect></Field>
      <Field><FieldLabel htmlFor="admin-user-name">Full name</FieldLabel><Input id="admin-user-name" required minLength={2} maxLength={120} disabled={saving} value={form.name} onChange={event=>setForm({...form,name:event.target.value})}/></Field>
      <Field><FieldLabel htmlFor="admin-user-email">Email address</FieldLabel><Input id="admin-user-email" type="email" required disabled={saving||editing!=='new'} value={form.email} onChange={event=>setForm({...form,email:event.target.value})}/></Field>
      <Field><FieldLabel htmlFor="admin-user-role">Role</FieldLabel><NativeSelect id="admin-user-role" disabled={saving} value={form.role} onChange={event=>changeRole(event.target.value)}>{isUbec?ubecRoleList.map(role=><NativeSelectOption key={role} value={role}>{role}</NativeSelectOption>):<><NativeSelectOption value="Data Entry Staff">Data Entry Staff</NativeSelectOption><NativeSelectOption value="Director">Director</NativeSelectOption><NativeSelectOption value="Executive Chairman">Executive Chairman</NativeSelectOption></>}</NativeSelect>{isOfficer&&editing==='new'&&<FieldDescription>Assessment Officers use a UBEC email address (@{ubecEmailDomain})</FieldDescription>}</Field>
      {isOfficer&&<Field><FieldLabel htmlFor="admin-user-role-title">Role name</FieldLabel><Input id="admin-user-role-title" required={editing==='new'} minLength={2} maxLength={maxRoleTitleLength} placeholder="e.g. UBEC Assessment Officer - Infrastructure" disabled={saving} value={form.roleTitle ?? ''} onChange={event=>setForm({...form,roleTitle:event.target.value})}/><FieldDescription>Shown as {form.roleTitle?.trim()||'the role name'} ({form.name.trim() || 'Full name'})</FieldDescription></Field>}
      {roleNeedsDepartment(form.role) && (isUbec ? <Field><FieldLabel htmlFor="admin-user-department">Department</FieldLabel><NativeSelect id="admin-user-department" required disabled={saving} value={form.departments[0]??''} onChange={event=>setForm({...form,department:event.target.value,departments:[event.target.value]})}><NativeSelectOption value="" disabled>Select department</NativeSelectOption>{departments.map(item=><NativeSelectOption key={item.id} value={item.id}>{departmentName(item.id)}</NativeSelectOption>)}</NativeSelect></Field> : <DepartmentCheckboxes departments={departments} support={isUbec ? [] : supportDepartments} selected={form.departments} components={form.role==='Data Entry Staff'} disabled={saving} onChange={values=>setForm({...form,departments:values,department:values[0]??''})}/>)}
      {isUbec&&form.role===ubecRoles.coordinator&&<Field><FieldLabel htmlFor="admin-user-coordinator-state">State</FieldLabel><NativeSelect id="admin-user-coordinator-state" required disabled={saving} value={form.coordinatorState??''} onChange={event=>setForm({...form,coordinatorState:event.target.value||null})}><NativeSelectOption value="" disabled>Select state</NativeSelectOption>{[...stateCodes].sort((a,b)=>stateDisplayName(a).localeCompare(stateDisplayName(b))).map(code=><NativeSelectOption key={code} value={code}>{stateDisplayName(code)}</NativeSelectOption>)}</NativeSelect><FieldDescription>Read-only access to this state&apos;s plans sent to UBEC</FieldDescription></Field>}
      <Field><FieldLabel htmlFor="admin-user-active">Account access</FieldLabel><NativeSelect id="admin-user-active" disabled={saving} value={String(form.active)} onChange={event=>setForm({...form,active:event.target.value==='true'})}><NativeSelectOption value="true">Active</NativeSelectOption><NativeSelectOption value="false">Inactive</NativeSelectOption></NativeSelect></Field>
      {!isUbec&&<Field orientation="horizontal" data-disabled={saving}><FieldLabel htmlFor="admin-user-create-plan">Allow creating action plans</FieldLabel><Switch id="admin-user-create-plan" disabled={saving||form.isBeapChair} checked={form.isBeapChair||form.canCreatePlan} onCheckedChange={canCreatePlan=>setForm({...form,canCreatePlan})}/></Field>}
      {!isUbec&&<Field orientation="horizontal" data-disabled={saving}><FieldContent><FieldLabel htmlFor="admin-user-manage-schools">Allow managing the School list</FieldLabel><FieldDescription>Opens the School list. Adding or changing schools also needs the administrator to allow manual changes; otherwise schools come from DNEMIS only.</FieldDescription></FieldContent><Switch id="admin-user-manage-schools" disabled={saving||form.isBeapChair||form.role==='Executive Chairman'} checked={form.isBeapChair||form.role==='Executive Chairman'||form.canManageSchools} onCheckedChange={canManageSchools=>setForm({...form,canManageSchools})}/></Field>}
      {!isUbec&&form.role==='Director'&&<Field orientation="horizontal" data-disabled={saving}><FieldLabel htmlFor="admin-user-beap-chair">Appoint as SUBEB BEAP Chair</FieldLabel><Switch id="admin-user-beap-chair" disabled={saving} checked={form.isBeapChair} onCheckedChange={isBeapChair=>setForm({...form,isBeapChair,canCreatePlan:isBeapChair||form.canCreatePlan})}/></Field>}
      {isUbec&&form.role===ubecRoles.director&&<Field orientation="horizontal" data-disabled={saving}><FieldContent><FieldLabel htmlFor="admin-user-ubec-chair">Also UBEC BEAP Chair</FieldLabel><FieldDescription>Releases, approves and returns plans while keeping the Director&apos;s work. UBEC can have up to 2 BEAP Chairs</FieldDescription></FieldContent><Switch id="admin-user-ubec-chair" disabled={saving} checked={!!form.isUbecBeapChair} onCheckedChange={isUbecBeapChair=>setForm({...form,isUbecBeapChair})}/></Field>}
      {formError&&<FieldError role="alert">{formError}</FieldError>}
    </FieldGroup><DialogFooter className="mt-6"><Button type="button" variant="outline" disabled={saving} onClick={()=>setEditing(null)}>Cancel</Button><Button type="submit" disabled={saving||(roleNeedsDepartment(form.role)&&form.departments.length===0)||(isUbec&&form.role===ubecRoles.coordinator&&!form.coordinatorState)}>{saving&&<Spinner data-icon="inline-start"/>}Save user</Button></DialogFooter></form></DialogContent></Dialog>
    <Dialog open={Boolean(reset)} onOpenChange={openState=>{if(!openState&&!saving)setReset(null);}}><DialogContent showCloseButton={!saving}><DialogHeader><DialogTitle>Reset password?</DialogTitle><DialogDescription>{reset?.name} will be signed out. A new password will be shown once for secure sharing.</DialogDescription></DialogHeader>{formError&&<Alert variant="destructive"><AlertDescription>{formError}</AlertDescription></Alert>}<DialogFooter><Button variant="outline" disabled={saving} onClick={()=>setReset(null)}>Cancel</Button><Button disabled={saving} onClick={()=>void save(true)}>{saving&&<Spinner data-icon="inline-start"/>}Reset password</Button></DialogFooter></DialogContent></Dialog>
    <CredentialsDialog credentials={credentials} idPrefix="admin-credential" onClose={()=>setCredentials(null)}/>
    <DeleteUserDialog user={deleting} endpoint="/api/admin/users" onClose={()=>setDeleting(null)} onDeleted={onChanged}/>
  </div>;
}
