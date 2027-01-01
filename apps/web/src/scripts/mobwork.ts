import { setInlineTitle } from '../lib/inline-title';
import { bibliographicVisualKind, bibliographicVisualLabel, referenceLinkState, referenceProcessKinds, referenceProcessLabel, referenceVisualKind } from '../lib/reference-visual';
import { autoLinkFirstWasabiCandidate, openWasabiCandidateDialog } from '../lib/wasabi-candidate-ui';

type MobileItem={id:string;title:string;type:string;persons:string;year:number|null;language:string;format:string;hasOriginal:boolean;hasOpenAlex:boolean;hasAnnotations:boolean;hasText:boolean;hasStructure:boolean;sizeBytes:number;progress:number;readAt:string|null;updatedAt:string};
type MobileLibrary={id:string;name:string;parentId:string|null;itemCount:number};
type MobileQuickFolder={id:string;name:string;depth:number;recentCount:number};
type MobilePayload={libraries:MobileLibrary[];quickFolders?:MobileQuickFolder[]};

function folderAbbreviation(name:string){
  return Array.from(name.normalize('NFD').replace(/\p{M}/gu,'').replace(/[^\p{L}\p{N}]/gu,'')).slice(0,3).join('').toUpperCase();
}

const ROW_HEIGHT=83;
const OVERSCAN=5;
const LAYOUT_STORAGE_KEY='seshat.mobwork.layout.v1';
const COVER_PALETTES=[
  {bg:'#2c3e50',fg:'#f4efe6',accent:'#c9a66b'},
  {bg:'#5a2a27',fg:'#f6efe8',accent:'#d9b08c'},
  {bg:'#264236',fg:'#eef3ee',accent:'#b7c9a8'},
  {bg:'#3e3347',fg:'#f2edf6',accent:'#cbb8d9'},
  {bg:'#4a3d28',fg:'#f6f1e6',accent:'#d8be8a'},
  {bg:'#243b4a',fg:'#edf4f7',accent:'#9bc1d1'},
];
const paletteFor=(title:string)=>{let h=0;for(let i=0;i<title.length;i+=1)h=((h<<5)-h+title.charCodeAt(i))|0;return COVER_PALETTES[Math.abs(h)%COVER_PALETTES.length];};
const failedMobCovers=new Set<string>();

export const mountMobwork=(root:HTMLElement)=>{
  const data=JSON.parse(document.getElementById('mobwork-data')?.textContent||'{"libraries":[]}') as MobilePayload;
  const list=root.querySelector<HTMLElement>('[data-mobile-list]')!;
  const spacer=root.querySelector<HTMLElement>('[data-list-spacer]')!;
  const windowHost=root.querySelector<HTMLElement>('[data-list-window]')!;
  const galleryHost=root.querySelector<HTMLElement>('[data-mobile-gallery]')!;
  const loading=root.querySelector<HTMLElement>('[data-mobile-loading]')!;
  const empty=root.querySelector<HTMLElement>('[data-mobile-empty]')!;
  const status=root.querySelector<HTMLOutputElement>('[data-result-status]')!;
  const resultTitle=root.querySelector<HTMLElement>('[data-result-title]')!;
  const scopeLabel=root.querySelector<HTMLElement>('[data-scope-label]')!;
  const form=root.querySelector<HTMLFormElement>('[data-mobile-search]')!;
  const search=form.elements.namedItem('q') as HTMLInputElement;
  const clear=root.querySelector<HTMLButtonElement>('[data-clear-search]')!;
  const sheet=document.querySelector<HTMLDialogElement>('[data-collection-sheet]')!;
  const collectionList=sheet.querySelector<HTMLElement>('[data-collection-list]')!;
  const quickFolders=root.querySelector<HTMLElement>('[data-quick-folders]')!;
  let items:MobileItem[]=[],hasMore=true,isLoading=false,offset=0,view:'recent'|'all'='recent',layout:'list'|'gallery'=localStorage.getItem(LAYOUT_STORAGE_KEY)==='gallery'?'gallery':'list',libraryId='',libraryName='',query='',requestVersion=0,searchTimer=0;
  let coverObserver:IntersectionObserver|null=null;
  let coverEpoch=0,activeMobCovers=0;
  const coverQueue:Array<{epoch:number;frame:HTMLElement;id:string}>=[];
  const pumpMobCovers=()=>{
    while(activeMobCovers<2&&coverQueue.length>0){
      const next=coverQueue.shift()!;
      if(next.epoch!==coverEpoch||failedMobCovers.has(next.id)||next.frame.querySelector('img'))continue;
      activeMobCovers+=1;
      const img=document.createElement('img');
      img.alt='';img.decoding='async';
      const done=()=>{activeMobCovers=Math.max(0,activeMobCovers-1);pumpMobCovers();};
      img.addEventListener('load',()=>{next.frame.classList.add('has-cover');done();},{once:true});
      img.addEventListener('error',()=>{failedMobCovers.add(next.id);img.remove();done();},{once:true});
      img.src=`/api/library/${encodeURIComponent(next.id)}/cover`;
      next.frame.append(img);
    }
  };

  const byteLabel=(value:number)=>value>=1_000_000_000?`${(value/1_000_000_000).toFixed(1)} GB`:value>=1_000_000?`${(value/1_000_000).toFixed(value>=10_000_000?0:1)} MB`:value>=1_000?`${Math.round(value/1_000)} KB`:value?`${value} B`:'';
  const updateControls=()=>{
    root.querySelectorAll<HTMLButtonElement>('[data-mobile-view]').forEach((button)=>button.setAttribute('aria-pressed',String(button.dataset.mobileView===view&&!libraryId)));
    root.querySelectorAll<HTMLButtonElement>('[data-mobile-layout]').forEach((button)=>button.setAttribute('aria-pressed',String(button.dataset.mobileLayout===layout)));
    quickFolders.querySelectorAll<HTMLButtonElement>('button[data-folder-id]').forEach((button)=>button.classList.toggle('is-active',button.dataset.folderId===libraryId));
    clear.hidden=!search.value;
    scopeLabel.textContent=libraryName|| (view==='recent'?'Recent':'All');
    resultTitle.textContent=query?`Results for “${query}”`:libraryName|| (view==='recent'?'Recent readings':'All references');
    status.value=isLoading&&!items.length?'loading…':`${items.length}${hasMore?'+':''}`;
  };

  const renderGallery=()=>{
    coverEpoch+=1;
    const epoch=coverEpoch;
    coverQueue.length=0;
    coverObserver?.disconnect();
    spacer.hidden=true;
    galleryHost.hidden=false;
    galleryHost.replaceChildren();
    if(typeof IntersectionObserver!=='undefined'){
      coverObserver=new IntersectionObserver((entries)=>{
        for(const entry of entries){
          if(!entry.isIntersecting)continue;
          const el=entry.target as HTMLElement & {__loadCover?:()=>void};
          coverObserver?.unobserve(el);
          el.__loadCover?.();
        }
      },{root:list,rootMargin:'220px'});
    }
    for(const item of items){
      const card=document.createElement('button');
      card.type='button';
      card.className='mobwork-card';
      card.dataset.referenceId=item.id;
      const palette=paletteFor(item.title||item.id);
      const frame=document.createElement('span');
      frame.className='mobwork-card-cover';
      frame.style.setProperty('--cover-bg',palette.bg);
      frame.style.setProperty('--cover-fg',palette.fg);
      frame.style.setProperty('--cover-accent',palette.accent);
      const fb=document.createElement('span');
      fb.className='mobwork-card-fb';
      const fbAuthor=document.createElement('small');
      fbAuthor.textContent=item.persons?item.persons.split(/[;,]/)[0].trim():(item.type||'');
      const fbTitle=document.createElement('strong');
      setInlineTitle(fbTitle,item.title);
      const fbYear=document.createElement('em');
      fbYear.textContent=item.year?String(item.year):'';
      fb.append(fbAuthor,fbTitle,fbYear);
      frame.append(fb);
      if(item.format){const b=document.createElement('span');b.className='mobwork-card-badge';b.textContent=item.format.toUpperCase();frame.append(b);}
      if(item.progress>0){const bar=document.createElement('i');bar.className='mobwork-card-progress';bar.style.setProperty('--progress',`${Math.max(0,Math.min(100,item.progress))}%`);frame.append(bar);}
      if(!failedMobCovers.has(item.id)){
        const loadCover=()=>{
          if(epoch!==coverEpoch||failedMobCovers.has(item.id)||frame.querySelector('img'))return;
          coverQueue.push({epoch,frame,id:item.id});
          pumpMobCovers();
        };
        if(coverObserver){(frame as HTMLElement&{__loadCover?:()=>void}).__loadCover=loadCover;coverObserver.observe(frame);}
        else loadCover();
      }
      const meta=document.createElement('span');meta.className='mobwork-card-meta';
      const t=document.createElement('strong');setInlineTitle(t,item.title);
      const s=document.createElement('small');s.textContent=[item.persons,item.year?String(item.year):''].filter(Boolean).join(' · ');
      meta.append(t,s);
      card.append(frame,meta);
      card.addEventListener('click',()=>window.dispatchEvent(new CustomEvent('seshat:open-reader',{detail:{id:item.id,title:item.title}})));
      galleryHost.appendChild(card);
    }
    status.value=isLoading&&!items.length?'loading…':`${items.length}${hasMore?'+':''}`;
  };

  const mountWasabiSwipe=(shell:HTMLElement,row:HTMLButtonElement,item:MobileItem)=>{
    const reveal=132;let pointerId=-1,startX=0,startY=0,offset=0,horizontal=false,wasOpen=false;
    const close=()=>{shell.dataset.actionsOpen='false';row.style.transition='transform .18s ease';row.style.transform='';};
    shell.querySelector('[data-wasabi-action="auto"]')?.addEventListener('click',(event)=>{event.stopPropagation();close();void autoLinkFirstWasabiCandidate({referenceId:item.id,title:item.title});});
    shell.querySelector('[data-wasabi-action="list"]')?.addEventListener('click',(event)=>{event.stopPropagation();close();void openWasabiCandidateDialog({referenceId:item.id,title:item.title});});
    shell.addEventListener('pointerdown',(event)=>{if(event.pointerType==='mouse'||(event.target as HTMLElement).closest('[data-wasabi-action]'))return;pointerId=event.pointerId;startX=event.clientX;startY=event.clientY;wasOpen=shell.dataset.actionsOpen==='true';offset=wasOpen?reveal:0;horizontal=false;row.style.transition='none';});
    shell.addEventListener('pointermove',(event)=>{if(event.pointerId!==pointerId)return;const dx=event.clientX-startX,dy=event.clientY-startY;if(!horizontal&&Math.abs(dx)>10&&Math.abs(dx)>Math.abs(dy)*1.2)horizontal=true;if(!horizontal)return;event.preventDefault();offset=Math.max(0,Math.min(reveal,(wasOpen?reveal:0)+dx));row.style.transform=`translateX(${offset}px)`;});
    const finish=(event:PointerEvent)=>{if(event.pointerId!==pointerId)return;row.style.transition='transform .18s ease';if(horizontal&&offset>54){shell.dataset.actionsOpen='true';row.dataset.swipeConsumed='true';row.style.transform=`translateX(${reveal}px)`;}else close();pointerId=-1;horizontal=false;};
    shell.addEventListener('pointerup',finish);shell.addEventListener('pointercancel',()=>{close();pointerId=-1;horizontal=false;});
  };

  const renderWindow=()=>{
    if(layout==='gallery'){renderGallery();return;}
    coverObserver?.disconnect();
    galleryHost.hidden=true;
    spacer.hidden=false;
    const viewport=Math.max(1,list.clientHeight);
    const start=Math.max(0,Math.floor(list.scrollTop/ROW_HEIGHT)-OVERSCAN);
    const end=Math.min(items.length,Math.ceil((list.scrollTop+viewport)/ROW_HEIGHT)+OVERSCAN);
    spacer.style.height=`${items.length*ROW_HEIGHT}px`;
    windowHost.style.transform=`translateY(${start*ROW_HEIGHT}px)`;
    windowHost.replaceChildren();
    for(let index=start;index<end;index+=1){
      const item=items[index];
      const shell=document.createElement('div');shell.className='mobwork-row-shell';shell.dataset.referenceId=item.id;
      const actions=document.createElement('div');actions.className='mobwork-row-actions';actions.ariaLabel='Wasabi link actions';
      const auto=document.createElement('button');auto.type='button';auto.dataset.wasabiAction='auto';auto.ariaLabel='Auto-link first Wasabi candidate';auto.innerHTML='<strong>W+</strong><small>Auto</small>';
      const candidates=document.createElement('button');candidates.type='button';candidates.dataset.wasabiAction='list';candidates.ariaLabel='Show Wasabi candidates';candidates.innerHTML='<strong>W</strong><small>List</small>';actions.append(auto,candidates);
      const row=document.createElement('button');row.type='button';row.className='mobwork-row';row.setAttribute('role','listitem');row.dataset.referenceId=item.id;
      const format=document.createElement('span');format.className='mobwork-row-format';const itemKind=bibliographicVisualKind(item.type),fileKind=referenceVisualKind(item.format,item.hasText),linkState=referenceLinkState(item),processes=referenceProcessKinds(item);format.title=[bibliographicVisualLabel(itemKind),linkState==='unlinked'?'No associated file':item.format.toUpperCase(),...processes.map(referenceProcessLabel)].filter(Boolean).join(' · ');const glyph=document.createElement('i');glyph.className=`tree-reference-glyph item-${itemKind} is-${linkState}`;glyph.dataset.fileKind=fileKind;if(processes.length){const dots=document.createElement('span');dots.className='tree-process-dots';dots.ariaHidden='true';processes.forEach((process)=>{const dot=document.createElement('i');dot.className=`tree-process-dot is-${process}`;dots.appendChild(dot);});glyph.appendChild(dots);}format.appendChild(glyph);
      const copy=document.createElement('span');copy.className='mobwork-row-copy';const title=document.createElement('strong');setInlineTitle(title,item.title);const meta=document.createElement('small');meta.textContent=[item.persons,item.year?String(item.year):'',item.language].filter(Boolean).join(' · ');copy.append(title,meta);
      const facts=document.createElement('span');facts.className='mobwork-row-facts';const size=document.createElement('small');size.textContent=byteLabel(item.sizeBytes);const arrow=document.createElement('span');arrow.textContent='›';facts.append(size,arrow);
      if(item.progress>0){const meter=document.createElement('i');meter.style.setProperty('--progress',`${Math.max(0,Math.min(100,item.progress))}%`);copy.appendChild(meter);}
      row.append(format,copy,facts);row.addEventListener('click',(event)=>{if(row.dataset.swipeConsumed==='true'){event.preventDefault();row.dataset.swipeConsumed='false';return;}window.dispatchEvent(new CustomEvent('seshat:open-reader',{detail:{id:item.id,title:item.title}}));});shell.append(actions,row);mountWasabiSwipe(shell,row,item);windowHost.appendChild(shell);
    }
    status.value=isLoading&&!items.length?'loading…':`${items.length}${hasMore?'+':''} loaded · ${end-start} in DOM`;
  };

  const load=async(replace=false)=>{
    if(isLoading&&!replace)return;
    if(replace){requestVersion+=1;items=[];offset=0;hasMore=true;list.scrollTop=0;renderWindow();}
    if(!hasMore)return;
    const version=requestVersion;isLoading=true;loading.hidden=Boolean(items.length);empty.hidden=true;updateControls();
    const url=new URL('/api/library/mobile',location.origin);url.searchParams.set('view',view);url.searchParams.set('limit','60');url.searchParams.set('offset',String(offset));if(libraryId)url.searchParams.set('libraryId',libraryId);if(query)url.searchParams.set('q',query);
    try{const response=await fetch(url,{cache:'no-store'});const result=await response.json().catch(()=>({}));if(!response.ok)throw new Error(result.error||'References could not be loaded.');if(version!==requestVersion)return;const incoming=(result.items||[]) as MobileItem[];items.push(...incoming);offset=items.length;hasMore=Boolean(result.hasMore);empty.hidden=Boolean(items.length);}
    catch(error){if(version===requestVersion){empty.hidden=false;empty.querySelector('strong')!.textContent=error instanceof Error?error.message:'References could not be loaded.';}}
    finally{if(version===requestVersion){isLoading=false;loading.hidden=true;updateControls();renderWindow();}}
  };

  const chooseView=(next:'recent'|'all')=>{view=next;libraryId='';libraryName='';sheet.close();updateControls();void load(true);};
  const chooseLibrary=(id:string,name:string)=>{view='all';libraryId=id;libraryName=name;if(sheet.open)sheet.close();updateControls();void load(true);};
  const chooseLayout=(next:'list'|'gallery')=>{if(layout===next)return;layout=next;localStorage.setItem(LAYOUT_STORAGE_KEY,next);list.scrollTop=0;updateControls();renderWindow();};
  root.querySelectorAll<HTMLButtonElement>('[data-mobile-view]').forEach((button)=>button.addEventListener('click',()=>chooseView(button.dataset.mobileView==='recent'?'recent':'all')));
  root.querySelectorAll<HTMLButtonElement>('[data-mobile-layout]').forEach((button)=>button.addEventListener('click',()=>chooseLayout(button.dataset.mobileLayout==='gallery'?'gallery':'list')));
  form.addEventListener('submit',(event)=>event.preventDefault());
  search.addEventListener('input',()=>{window.clearTimeout(searchTimer);clear.hidden=!search.value;searchTimer=window.setTimeout(()=>{query=search.value.trim();void load(true);},260);});
  clear.addEventListener('click',()=>{search.value='';query='';clear.hidden=true;search.focus();void load(true);});
  root.querySelector('[data-focus-search]')?.addEventListener('click',()=>search.focus());
  root.querySelectorAll('[data-open-collections]').forEach((button)=>button.addEventListener('click',()=>sheet.showModal()));
  sheet.querySelector('[data-close-collections]')?.addEventListener('click',()=>sheet.close());sheet.addEventListener('click',(event)=>{if(event.target===sheet)sheet.close();});

  const children=new Map<string|null,MobileLibrary[]>();data.libraries.forEach((library)=>{const values=children.get(library.parentId)||[];values.push(library);children.set(library.parentId,values);});children.forEach((values)=>values.sort((a,b)=>a.name.localeCompare(b.name)));
  const addCollection=(library:MobileLibrary,depth:number)=>{const button=document.createElement('button');button.type='button';button.style.setProperty('--depth',String(Math.min(7,depth)));const marker=document.createElement('i');const label=document.createElement('span');label.textContent=library.name;const count=document.createElement('small');count.textContent=String(library.itemCount);button.append(marker,label,count);button.addEventListener('click',()=>chooseLibrary(library.id,library.name));collectionList.appendChild(button);(children.get(library.id)||[]).forEach((child)=>addCollection(child,depth+1));};
  const all=document.createElement('button');all.type='button';all.innerHTML='<i></i><span>All references</span><small>∞</small>';all.addEventListener('click',()=>chooseView('all'));collectionList.appendChild(all);(children.get(null)||[]).forEach((library)=>addCollection(library,0));

  // Build gestural theme folder cards from top-level theme collections (e.g. 01..14 under Zotero root)
  const zoteroRoot=(children.get(null)||[]).find((l)=>/^zotero$/i.test(l.name.trim()));
  const themeFolders=(zoteroRoot?(children.get(zoteroRoot.id)||[]):(children.get(null)||[]))
    .filter((l)=>!l.id.startsWith('inbox:')&&!/^(zotero|inbox|all references|_mishmash)$/i.test(l.name.trim()));
  const folderCards=themeFolders.length?themeFolders.map((f)=>({id:f.id,name:f.name,count:f.itemCount})):(data.quickFolders||[]).map((f)=>({id:f.id,name:f.name,count:f.recentCount}));
  folderCards.forEach((folder,index)=>{
    const button=document.createElement('button');
    button.type='button';
    button.dataset.tone=String(index%6);
    button.dataset.folderId=folder.id;
    button.title=folder.name;
    button.setAttribute('aria-label',folder.name);
    const top=document.createElement('span');top.className='mobwork-folder-top';
    const icon=document.createElement('i');
    const count=document.createElement('span');count.className='mobwork-folder-count';count.textContent=folder.count>0?String(folder.count):'';
    top.append(icon,count);
    const label=document.createElement('span');label.className='mobwork-folder-name';
    label.textContent=folder.name.replace(/^\d+\s+/,'')||folderAbbreviation(folder.name);
    button.append(top,label);
    button.addEventListener('click',()=>chooseLibrary(folder.id,folder.name));
    quickFolders.appendChild(button);
  });
  quickFolders.hidden=!quickFolders.childElementCount;

  const themeButton=root.querySelector<HTMLButtonElement>('[data-mobile-theme]')!;
  const applyThemeButton=()=>{const dark=document.documentElement.getAttribute('data-theme')==='dark';themeButton.setAttribute('aria-label',dark?'Switch to light theme':'Switch to dark theme');themeButton.dataset.mode=dark?'dark':'light';};
  themeButton.addEventListener('click',()=>{const dark=document.documentElement.getAttribute('data-theme')==='dark';const next=dark?'light':'dark';const preset=localStorage.getItem(`seshat-theme-${next}-preset`)||(next==='dark'?'ink':'papyrus');try{localStorage.setItem('seshat-theme',next);localStorage.setItem('seshat-theme-preset',preset);localStorage.setItem(`seshat-theme-${next}-preset`,preset);}catch{}document.cookie=`seshat-theme=${next}; path=/; max-age=31536000; SameSite=Lax`;document.documentElement.setAttribute('data-theme',next);document.documentElement.setAttribute('data-theme-preset',preset);document.documentElement.classList.toggle('dark-theme',next==='dark');window.dispatchEvent(new CustomEvent('seshat:theme-changed',{detail:{theme:next,preset}}));applyThemeButton();});applyThemeButton();

  list.addEventListener('scroll',()=>{if(layout==='list')renderWindow();if(hasMore&&!isLoading&&list.scrollTop+list.clientHeight>list.scrollHeight-ROW_HEIGHT*10)void load();},{passive:true});
  new ResizeObserver(renderWindow).observe(list);updateControls();void load(true);
};
