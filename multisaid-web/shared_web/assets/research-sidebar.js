(() => {
    'use strict';
    if (document.getElementById('research-assistant') || window.top !== window) return;
    const host = document.createElement('div');
    host.id = 'research-assistant';
    const root = host.attachShadow({mode:'open'});
    const $ = selector => root.querySelector(selector);
    const icons = {
        mark: '<circle cx="5" cy="15" r="2.4"/><circle cx="12" cy="6" r="2.4"/><circle cx="19" cy="15" r="2.4"/><path d="m6.6 13 4-5m2.9 0 4 5M7.5 15h9M12 18v4m-2-2h4"/>',
        history: '<path d="M3 11a9 9 0 1 1 2.5 7.1M3 5v6h6m3-4v5l3 2"/>',
        add: '<path d="M12 4v16M4 12h16"/>',
        close: '<path d="m6 6 12 12M6 18 18 6"/>',
        edit: '<path d="M4 16 16 4a2.8 2.8 0 0 1 4 4L8 20l-5 1zM14 6l4 4"/>',
        send: '<path d="M12 20V4M5 11l7-7 7 7"/>',
        next: '<path d="M4 12h16m-6-6 6 6-6 6"/>',
        pin: '<circle cx="12" cy="12" r="7.5"/><circle cx="12" cy="12" r="2.5"/><path d="M12 1v4m0 14v4M1 12h4m14 0h4"/>'
    };
    const icon = id => '<svg aria-hidden="true" viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">' + icons[id] + '</svg>';
    const action = (id, label) => '<button type="button" class="tool" id="'+id+'" aria-label="'+label+'" title="'+label+'">'+icon(id)+'</button>';
    root.innerHTML = `
        <button type="button" id="launch" aria-controls="side" aria-expanded="false" title="Open AI Assistant">${icon('mark')}<span>AI Assistant</span></button>
        <aside id="side" aria-label="AI Assistant" hidden>
          <header><div class="mark">${icon('mark')}</div><h2>AI Assistant</h2>
            ${action('history','Task history')}${action('add','New task')}${action('close','Close AI Assistant')}
          </header>
          <section id="tasks" hidden aria-label="Saved tasks">
            <h3>Research tasks</h3><div id="recent"></div>
            <p id="storage"></p><button type="button" class="text" id="clear">Clear all tasks</button>
          </section>
          <div id="context">${icon('pin')}<span></span></div>
          <section id="goal" hidden><div><small>Research goal</small><p></p></div>${action('edit','Edit research goal')}</section>
          <nav aria-label="Task views" hidden>
            <button type="button" id="chat" aria-pressed="true">Conversation</button>
            <button type="button" id="steps" aria-pressed="false">Analysis plan <span></span></button>
          </nav>
          <div id="scroll" tabindex="0" role="region" aria-label="Research workspace">
            <section id="welcome"><small>Research guide</small><h3>What would you like to explore?</h3>
              <p>Find datasets, compare samples or build a route across assays using the multiSAID catalog.</p>
              <div id="starters"></div>
            </section>
            <section id="thread" aria-label="Messages"></section>
            <section id="route" aria-label="Analysis steps"></section>
            <div id="follow"></div>
            <p id="status" role="status"></p>
          </div>
          <footer>
            <div id="editing" hidden>Editing your research goal <button type="button" class="text">Cancel</button></div>
            <form><textarea rows="2" maxlength="1600" placeholder="Ask a research question…" aria-label="Ask a research question"></textarea>
              <button id="send" type="submit" aria-label="Send question" title="Send question">${icon('send')}</button></form>
            <div class="foot"><span>Local AI · Check source results</span><button class="text" id="info" type="button" aria-expanded="false">How it works</button></div>
            <p id="notice" hidden>A local intent classifier and catalog search suggest steps from public records and your page context. This guide does not run analyses or establish biological findings. Only dataset and feature queries go to multiSAID. Keep personal data out of questions. Clear saved tasks in Task history.</p>
          </footer>
        </aside>`;
    const css = document.createElement('link');
    css.rel = 'stylesheet';
    css.href = '/assets/research-sidebar.css?v=20261216';
    host.hidden = true;
    css.onload = () => {
        host.hidden = false;
        // The deferred spatial layout creates the Sample Browser link.
        if (document.body.matches('[data-omics="spatial"][data-module="regions"]')) {
            if (document.querySelector('[data-st-navigation] .sample-browser-back')) attachRegionLauncher();
            else document.addEventListener('DOMContentLoaded', attachRegionLauncher, {once:true});
        }
        // The upstream scRNA transition transforms <body>, which otherwise
        // makes even fixed descendants scroll with its full document height.
        if (host.showPopover) {
            host.popover = 'manual';
            host.showPopover();
        }
    };
    root.prepend(css);
    document.body.append(host);

    const moduleNames = {
        'cross-study':'ST · Cross-study', spatial:'Spatial Transcriptomics', accessibility:'ATAC-seq',
        chromatin:'Histone ChIP/CUT', methylation:'WGBS', mirna:'microRNA', scrna:'scRNA-seq',
        'cross-omics':'Cross-omics', general:'multiSAID'
    };
    function pageContext() {
        const {pathname, search, hash} = location;
        const q = new URLSearchParams(search);
        const key = pathname.split('/')[2];
        const page = pathname.endsWith('/cross-study.html') ? 'cross-study'
            : pathname.startsWith('/cross-omics/') ? 'cross-omics'
            : /^\/(assays|review)\//.test(pathname) ? ({wgbs:'methylation',atac:'accessibility'})[key] || key
            : /^\/(browse|details|gene-|compare|psospotter|featureplot|deg-search|expression|umap)/i.test(pathname) ? 'scrna' : 'general';
        const first = (...keys) => keys.map(k => q.get(k)).find(Boolean) || '';
        // The integration matrix and regulatory views use different cohorts.
        // Read the active result, never the hidden gene-search input.
        if (page==='cross-omics') {
            const tool = pathname.includes('/research/') ? 'research'
                : ['#integration','#priority','#regulatory'].includes(hash) ? hash.slice(1) : 'evidence';
            const network = ['priority','regulatory'].includes(tool);
            const params = {};
            const keys = network ? 'contrast species direction kind cut mature target min sort picked'
                : 'genes flank focus library methylome experiment slide tracks chrom start end assembly';
            for (const k of keys.split(' ')) if (first(k)) params[k]=first(k);
            const species = network ? first('species') || document.getElementById('co-species')?.value : '';
            const gene = network ? first('target') : tool==='research' && first('mode')==='rna-atac' && q.has('panelGene')
                ? first('panelGene') : first('gene') || (tool==='integration' ? first('genes').split(',')[0] : '');
            const study = network ? first('contrast').match(/GSE\d+/i)?.[0] || '' : '';
            return {module:page,tool,params,species,study,gene,path:pathname+search+hash,title:document.title,
                dataset:'',samples:[],topic:tool,contrast:network?first('contrast'):'',mirna:network?first('mature'):'',
                assembly:network?'':first('assembly')};
        }
        const dataset = first('dataset','said','id','datasetId','datasetID','dataset_id','slide','library','sample');
        const gene = first('gene','symbol','geneName','geneSymbol','mr.expression.gene','mr.targets.target')
            || (document.querySelector('#ov-gene, #cross-gene, #st-cross-gene')?.value || '').trim();
        const study = first('study','mr.expression.study','mr.differential.study') || dataset.match(/GSE\d+/i)?.[0] || '';
        const topics = {
            domains:'architecture',markers:'architecture','svg-go':'molecular',pathways:'molecular',deg:'differential',
            'cell-distribution':'microenvironment',niches:'niche','spatial-map':'expression','cell-type':'microenvironment',niche:'microenvironment',neighborhood:'interactions',cci:'interactions',
            gradients:'interactions','roi-selection':'roi','region-comparison':'roi','sample-overview':'expression'
        };
        const topic = q.get('topic') || topics[hash.slice(1)] || q.get('tab') || '';
        const fragment = '#cross-study-comparison?';
        const ids = page==='cross-study' && hash.startsWith(fragment)
            ? new URLSearchParams(hash.slice(fragment.length)).getAll('sample') : q.getAll('sample');
        const samples = [...new Set([dataset, ...ids, q.get('compare')].filter(Boolean))];
        return {module:page, path:pathname + search + hash, title:document.title, dataset, gene, study, samples, topic,
            assembly:first('assembly','genome'),chrom:first('chrom','chr'),start:first('start'),end:first('end'),
            contrast:first('contrast','comparison','mr.differential.contrast'),mirna:first('mirna','mr.expression.mirna')};
    }
    const labels = c => c.module==='cross-omics' ? [({evidence:'Gene evidence',integration:'Integration',regulatory:'Regulatory Explorer',priority:'Target Prioritization',research:'Research workspace'})[c.tool],c.species,c.study,c.gene||c.mirna].filter(Boolean).join(' · ') : [moduleNames[c.module] || 'multiSAID', c.samples.length>1 ? c.samples.length+' samples' : c.dataset.split(':').pop() || c.study, c.gene || c.mirna].filter(Boolean).join(' · ');
    const el = (tag, text, cls) => {
        const node = document.createElement(tag);
        if (text != null) node.textContent = text;
        if (cls) node.className = cls;
        return node;
    };
    function internal(href) {
        if (!href || typeof href !== 'string') return '';
        try {
            const url = new URL(href, location.origin);
            if (url.origin === location.origin && !url.username && !url.password &&
                /^\/(?:assays\/|cross-omics\/|review\/|releases\/|[\w-]+(?:\.jsp)?$)/.test(url.pathname))
                return url.pathname + url.search + url.hash;
        } catch { /* Invalid research links remain non-interactive. */ }
        return '';
    }
    const key = 'multiSAID.research.tasks.v1';
    const ttl = 86400000;
    const fresh = () => ({id:crypto.randomUUID?.() || Array.from(crypto.getRandomValues(new Uint32Array(4))).join('-'), updated:Date.now(), goal:'', messages:[], done:[], visited:[], draft:''});
    let persistent = true;
    function load() {
        try {
            const data = JSON.parse(localStorage.getItem(key) || 'null');
            if (data?.tasks?.length) {
                const tasks = data.tasks.filter(t => Date.now()-t.updated < ttl && Array.isArray(t.messages) && Array.isArray(t.done) && Array.isArray(t.visited));
                if (tasks.length) return {tasks, id:data.id, open:!!data.open};
                localStorage.removeItem(key);
            }
        } catch { persistent = false; }
        return {tasks:[],open:false};
    }
    let data = load();
    let task = data.tasks.find(t => t.id === data.id) || data.tasks[0] || fresh();
    let view = 'chat', editing = false, sending = false, timer, contextKey = '';
    const input = $('textarea');
    const log = $('#scroll');
    const pane = $('#side');
    function save() {
        task.updated = Date.now();
        // Merge other tabs' tasks without changing this tab's question or selection.
        const others = load().tasks;
        data.tasks = [task,...others.filter(t => t.id !== task.id)].filter(t => t.goal || t.draft || t.messages.length).slice(0,10);
        data.id = task.id;
        data.open = !pane.hidden;
        try {localStorage.setItem(key,JSON.stringify(data));}
        catch {persistent = false;}
    }
    const progressKey = step => [step.id || step.title, internal(step.href)].join('|');
    function progress() {
        const steps = task.plan?.steps || [];
        const complete = steps.filter(s => task.done.includes(progressKey(s))).length;
        $('#steps span').textContent = complete + '/' + steps.length;
        $('#steps').setAttribute('aria-pressed', view === 'steps');
        $('#chat').setAttribute('aria-pressed', view === 'chat');
        $('nav').hidden = !steps.length;
    }
    function options(where, items) {
        where.replaceChildren();
        for (const text of items) {
            const btn = el('button',text,'suggest');
            btn.type = 'button';
            btn.insertAdjacentHTML('beforeend',icon('next'));
            btn.onclick = () => { if (!sending) ask(text); };
            where.append(btn);
        }
    }
    function starters(c) {
        const gene = /^[a-zA-Z][a-zA-Z0-9.-]{1,20}$/.test(c.gene) ? c.gene : 'KRT14';
        if (['regulatory','priority'].includes(c.tool)) return [
            'Interpret this result and its limitations',
            'Prioritize targets in this comparison',
            'Review this regulatory network'
        ];
        const local = {
            spatial:'Compare '+gene+' expression across ST studies',
            'cross-study':'Compare cell composition in these spatial samples',
            accessibility:'Explore open chromatin near '+gene+' in ATAC-seq',
            chromatin:'Inspect histone marks near '+gene,
            methylation:'Explore CpG methylation around '+gene,
            mirna:'Find experimentally supported targets of miR-21-5p',
            scrna:'Explore '+gene+' expression in single cells',
            'cross-omics':'Which assays can help prioritize '+gene+'?',
            general:'Find spatial datasets for psoriasis'
        };
        const first = c.module==='cross-study' ? 'Explain this grid and any missing results'
            : c.topic==='differential' ? 'How should I interpret this DEG result?' : local[c.module];
        return [first || local.general,
            ['spatial','cross-study'].includes(c.module) ? 'Compare domains and markers across sections' : 'Compare spatial patterns across studies',
            'Link '+gene+' expression to chromatin and DNA methylation'];
    }
    function refreshContext() {
        const c = pageContext();
        const k = [c.path,c.gene,c.title].join('|');
        if (contextKey === k) return;
        contextKey = k;
        $('#context span').textContent = labels(c);
        $('#context span').title = labels(c);
        options($('#starters'),starters(c));
    }
    function showPlan() {
        const route = $('#route');
        route.replaceChildren();
        if (!task.plan?.steps.length || sending) return;
        const ol = el('ol');
        task.plan.steps.forEach((step,i) => {
            const li = el('li'), id = progressKey(step), a = internal(step.href);
            const check = el('input');
            check.type = 'checkbox';
            check.checked = task.done.includes(id);
            check.setAttribute('aria-label','Completed step '+(i+1)+' — '+step.title);
            check.onchange = () => {
                task.done = task.done.filter(v => v !== id);
                if (check.checked) task.done.push(id);
                progress(); save();
            };
            const body = el('div'), title = el(a?'a':'strong', (i+1)+'. '+step.title);
            if (a) {
                title.href = a;
                title.insertAdjacentHTML('beforeend',icon('next'));
                title.onclick = () => {
                    if (!task.visited.includes(id)) task.visited.push(id);
                    save();
                };
            }
            body.append(title);
            if (step.detail) body.append(el('p',step.detail));
            if (task.visited.includes(id)) body.append(el('small','Visited'));
            li.append(check,body);
            ol.append(li);
        });
        route.append(el('small','Analysis plan'),ol);
        if (view==='steps') route.append(el('p','Check each step after reviewing its evidence.','hint'));
    }
    function render(scroll = false) {
        $('#welcome').hidden = task.messages.length > 0;
        $('#goal').hidden = !task.goal;
        $('#goal p').textContent = task.goal;
        $('#goal p').title = task.goal;
        $('#editing').hidden = !editing;
        $('#edit').disabled = sending;
        $('#send').disabled = sending || !input.value.trim();
        $('#add').disabled = sending;
        $('#history').disabled = sending;
        input.placeholder = editing ? 'Revise your goal…' : task.goal ? 'Ask a follow-up or change direction…' : 'Ask a research question…';
        const thread = $('#thread');
        thread.hidden = view==='steps';
        thread.replaceChildren();
        for (const m of task.messages) {
            const node = el('article',null,m.role === 'user' ? 'user':'answer');
            if (m.context) node.append(el('small',m.context));
            node.append(el('p',m.content));
            thread.append(node);
        }
        progress();
        showPlan();
        const follow = $('#follow');
        follow.hidden = view==='steps' || sending;
        options(follow,task.plan?.suggestions?.slice(0,3) || []);
        $('#status').textContent = sending ? 'Checking relevant records and routes…' :
            task.pending ? 'Navigation interrupted the last request. Send it again to retry.' : '';
        if (scroll) requestAnimationFrame(() => {
            const last = thread.lastElementChild;
            if (last && !thread.hidden) log.scrollTop += last.getBoundingClientRect().top - log.getBoundingClientRect().top - 15;
            else log.scrollTop = 0;
        });
    }
    const scripts = new Map();
    function dependency(name) {
        if (!scripts.has(name)) scripts.set(name,new Promise((resolve,reject) => {
            const script = document.createElement('script');
            script.src='/assets/research-'+name+'.js?v=20261218-lookup';
            script.onload=resolve;
            script.onerror=() => { scripts.delete(name); reject(new Error(name)); };
            document.head.append(script);
        }));
        return scripts.get(name);
    }
    // Ground questions about the current result in rendered public evidence.
    // Distinguish loading, query errors, absent data and completed tests.
    function explainPage(q,c,previous) {
        if (!/missing|blank|why (?:no|is|are)|not available|unavailable|no (?:data|results?|hits?|significant)|what (?:is|can i|am i) (?:see|shown|looking)|interpret|comparable|limitations?|explain (?:this|these|the grid)|缺失|空白|解读|可比/.test(q.toLowerCase())) return;
        let answer = '';
        if (['regulatory','priority'].includes(c.tool)) {
            const status=document.querySelector('#co-feedback')?.textContent || '';
            const design=document.querySelector('#co-model')?.textContent.trim() || '';
            const caution=c.tool==='priority'
                ? 'Ranks reflect database support under the selected filters. They do not measure treatment efficacy.'
                : 'Direction describes the miRNA. Reporter support and computational predictions do not establish a target response in this tissue.';
            return {answer:[design.replace('Study results ↗',''),status,caution].filter(Boolean).join('\n\n'),
                steps:[],memory:{module:'cross-omics',mode:c.tool,species:c.species},
                suggestions:['Prioritize targets in this comparison','Review this regulatory network']};
        }
        if (c.module==='cross-study') {
            const grid = [...document.querySelectorAll('#st-cross-result .cp-cell')];
            const ready = grid.filter(el=>el.dataset.state==='ready');
            const missing = grid.filter(el=>el.dataset.state==='unavailable');
            const errors = grid.filter(el=>el.dataset.state==='error');
            const pending = grid.length - ready.length - missing.length - errors.length;
            const limits = document.querySelector('#st-cross-result .cp-intro .cp-note')?.textContent || '';
            if (!grid.length) return;
            const notes = [ready.length+' of '+grid.length+' panels are available in the current comparison.'];
            if (pending) notes.push(pending+' still loading. Wait for the grid to finish.');
            if (errors.length) notes.push(errors.length+' failed to load. Use Retry before interpreting coverage.');
            for (const item of [...missing,...errors].slice(0,6)) {
                const reason = item.querySelector('.cp-missing')?.textContent;
                notes.push(item.getAttribute('aria-label')+' — '+(reason || 'No source value.'));
            }
            if (missing.length) notes.push('Missing measurements are not zero. Check each platform’s measured panel.');
            notes.push(limits);
            answer=notes.filter(Boolean).join('\n\n');
        } else if (c.module==='spatial' && (c.topic==='differential' || /\bdeg|differential|significant/i.test(q))) {
            const state=document.querySelector('#deg [data-deg-state]');
            if (!state?.textContent) return;
            const outcome={
                unavailable:'This dataset has no applicable comparison.',
                'no-hits':'The test was performed. No gene passed its significance criteria.',
                tested:'This comparison includes significant genes. Check the contrast direction and adjusted P values.',
                descriptive:'This contrast is descriptive. It cannot support an inference of significance.'
            }[state.dataset.degState];
            answer=[outcome,state.textContent.trim()].filter(Boolean).join('\n\n');
        }
        if (!answer) return;
        return {
            answer, steps:previous?.steps || [],
            memory:{...previous?.memory,module:'spatial',samples:c.samples,topic:c.topic,mode:c.module==='cross-study'?'compare':'single'},
            suggestions:c.module==='cross-study' ? ['Compare domains in these samples','Compare cell composition in these samples'] : ['Explore spatial expression in this sample']
        };
    }
    async function ask(question) {
        question = question.trim().slice(0,1600);
        if (!question || sending) return;
        sending = true;
        const c = pageContext(), changed = editing, taskId=task.id;
        const previous = task.plan || null;
        if (!task.goal || changed) task.goal = question;
        editing = false;
        view = 'chat';
        input.value = '';
        task.draft = '';
        const history = changed ? [] : task.messages.slice(-12);
        task.messages.push({role:'user',content:question,context:(changed?'Updated goal · ':'')+labels(c)});
        if (changed) {task.plan=null;task.done=[];task.visited=[];}
        task.messages = task.messages.slice(-59);
        task.pending = question;
        save(); render(true);
        let timeout;
        try {
            let result;
            const next = !changed && previous?.steps.length && /^(?:what(?:'s| is)? next|next(?: step)?|continue|where was i|resume|what should i do next|下一步|继续)[?？.! ]*$/i.test(question);
            const explanation = explainPage(question,c,changed?null:previous);
            if (explanation) {
                result = explanation;
            } else if (next) {
                const remaining = previous.steps.filter(step => !task.done.includes(progressKey(step)));
                result = {...previous,answer:remaining.length
                    ? 'Next step — '+remaining[0].title+'\n'+(remaining[0].detail || 'Open the step below to review the source data.')
                    : 'You have checked all steps in this plan. Edit your goal to investigate a new question or revisit any source below.'};
            } else {
                const plan = async () => {
                    await Promise.all([dependency('intent'),dependency('planner')]);
                    c.intent = window.MultiSAIDIntent(question);
                    return window.MultiSAIDPlanner.plan({question,goal:task.goal,context:c,previous:changed?null:previous,history});
                };
                result = await Promise.race([plan(),new Promise((_,reject) => {
                    timeout = setTimeout(() => reject(new Error('Timeout')), 30000);
                })]);
            }
            if (!result || !result.answer || !Array.isArray(result.steps)) throw new Error('Invalid plan');
            if (taskId!==task.id) return;
            if (!result.steps.length && previous?.steps?.length && !changed && !explanation) {
                result = {...result,answer:result.answer+'\n\nYour previous steps are still available below.',steps:previous.steps};
            }
            task.plan = result;
            task.messages.push({role:'assistant', content:result.answer});
        } catch {
            if (taskId!==task.id) return;
            task.messages.push({role:'assistant',content:'The research guide could not finish checking the catalog. Please retry.'+(task.plan ? ' The previous plan is still shown below.':'')});
            task.draft = input.value || question;
            input.value = task.draft;
        } finally {
            clearTimeout(timeout);
            sending = false;
            task.pending = '';
            save(); render(true);
        }
    }
    function useTask(t) {
        task=t;
        input.value=task.draft || task.pending || '';
        view='chat';
        editing=false;
        $('#tasks').hidden=true;
        $('#info').setAttribute('aria-expanded','false');
        $('#notice').hidden=true;
        contextKey='';
        refreshContext();
        save();render(true);
        input.focus({preventScroll:true});
    }
    // Keep the ROI canvas and CSV controls clear on phones. The assistant
    // stays in its original shadow root so drafts and open tasks survive resize.
    let regionLauncher;
    function attachRegionLauncher() {
        const back = document.querySelector('[data-st-navigation] .sample-browser-back');
        if (!back) return;
        const mobile = matchMedia('(max-width:640px)');
        const button = document.createElement('button');
        button.type = 'button';
        button.className = 'st-ask-assistant';
        button.innerHTML = icon('mark') + 'AI Assistant';
        button.onclick = () => toggle(pane.hidden);
        back.after(button);
        function sync() {
            const focused = root.activeElement === $('#launch') || document.activeElement === button;
            regionLauncher = mobile.matches ? button : null;
            button.hidden = !regionLauncher;
            button.setAttribute('aria-expanded', String(!pane.hidden));
            $('#launch').hidden = !pane.hidden || mobile.matches;
            if (focused && pane.hidden) (regionLauncher || $('#launch')).focus({preventScroll:true});
        }
        mobile.addEventListener('change', sync);
        sync();
    }

    function toggle(open, focus=true) {
        pane.hidden=!open;
        $('#launch').hidden=open || !!regionLauncher;
        regionLauncher?.setAttribute('aria-expanded',String(open));
        $('#launch').setAttribute('aria-expanded',String(open));
        clearInterval(timer);
        if (open) {
            contextKey='';
            refreshContext();
            timer=setInterval(refreshContext,800);
            render(true);
            if (focus) input.focus({preventScroll:true});
        } else {
            $('#tasks').hidden=true;
            if (focus) (regionLauncher || $('#launch')).focus({preventScroll:true});
        }
        try { sessionStorage.setItem(key+'.open',String(open)); } catch { /* private browsing */ }
        if (task.goal || task.draft) save();
    }
    function tasks() {
        const menu = $('#tasks');
        menu.hidden=!menu.hidden;
        if (menu.hidden) return;
        const recent=$('#recent');
        recent.replaceChildren();
        const saved=load().tasks;
        for (const t of saved) {
            const button=el('button',t.goal || t.draft);
            button.type='button';
            button.setAttribute('aria-current',String(task.id===t.id));
            button.onclick=()=>useTask(t);
            recent.append(button);
        }
        $('#storage').textContent = !persistent ? 'Storage is unavailable in this browser.'
            : 'Up to 10 tasks on this browser. Tasks expire after 24 hours of inactivity.';
        $('#clear').hidden=!saved.length;
        $('#clear').textContent='Clear all tasks';
    }
    $('#launch').onclick=()=>toggle(true);
    $('#close').onclick=()=>toggle(false);
    $('#history').onclick=tasks;
    $('#add').onclick=()=>useTask(fresh());
    $('#clear').onclick=() => {
        if ($('#clear').textContent!=='Confirm removal') {
            $('#clear').textContent='Confirm removal';
            return;
        }
        try { localStorage.removeItem(key); } catch { /* storage disabled */ }
        data={tasks:[]};
        useTask(fresh());
    };
    $('#edit').onclick=() => {
        editing=true;
        input.value=task.goal;
        input.focus();input.select();render();
    };
    $('#editing button').onclick=() => {editing=false;input.value=task.draft||'';render();};
    $('#info').onclick=() => {
        const p=$('#notice');
        p.hidden=!p.hidden;
        $('#info').setAttribute('aria-expanded',String(!p.hidden));
    };
    for (const name of ['steps','chat']) $('#'+name).onclick=() => {view=name;render(true);};
    root.addEventListener('keydown',event=>{
        event.stopPropagation();
        if (event.key==='Escape') {
            if (!$('#tasks').hidden) $('#tasks').hidden=true;
            else if (editing) $('#editing button').click();
            else toggle(false);
        }
    });
    root.addEventListener('click',e=>{
        if (!$('#tasks').contains(e.target) && !$('#history').contains(e.target)) $('#tasks').hidden=true;
    });
    input.oninput=() => {
        $('#send').disabled=sending || !input.value.trim();
        if (!editing) task.draft=input.value;
    };
    input.onkeydown=e=>{
        if (e.key==='Enter' && !e.shiftKey && !e.isComposing) {
            e.preventDefault();ask(input.value);
        }
    };
    $('form').onsubmit=e=>{e.preventDefault(); ask(input.value);};
    window.addEventListener('pagehide',() => {
        clearInterval(timer);
        if (sending) task.draft=task.messages.at(-1)?.content || '';
        if (!pane.hidden && (task.goal || task.draft)) save();
    });
    window.addEventListener('storage', event => {
        if (event.key!==key) return;
        const other = load();
        if (task.goal && !other.tasks.some(t=>t.id===task.id)) {
            task=fresh();
            input.value='';
            editing=false;
            view='chat';
            $('#tasks').hidden=true;
            render();
        }
    });
    function resume() {
        data=load();
        task=data.tasks.find(t=>t.id===data.id) || fresh();
        input.value=task.draft || task.pending || '';
        let open=false;
        try {open=sessionStorage.getItem(key+'.open')==='true';} catch { /* private browsing */ }
        toggle(open,false);
    }
    window.addEventListener('pageshow',e=>{if(e.persisted) resume();});
    resume();
})();
