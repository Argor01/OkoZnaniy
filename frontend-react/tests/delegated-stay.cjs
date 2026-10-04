const { chromium } = require('/app/node_modules/playwright');
const assert = require('node:assert/strict');
const base = process.env.BASE_URL || 'http://oko-delegated-stay-preview';
(async () => {
 const browser = await chromium.launch({headless:true,args:['--no-sandbox']});
 try {
 for(const width of [1440,390]) for(const role of ['admin','director','client']) for(const ownerRole of role==='client'?['client']:['client','expert']) {
  const context=await browser.newContext({viewport:{width,height:1000}});
  const actor={id:9001,username:'qa_'+role,role,is_active:true,is_staff:role!=='client',balance:'0',frozen_balance:'0'};
  const owner={id:9002,username:'qa_owner',email:'qa@example.test',role:ownerRole,is_active:true};
  const delegated=role!=='client';let failNext=delegated,uploads=0,created=0;const posts=[],errors=[],navigations=[];
  await context.addInitScript(role=>{localStorage.setItem('cookie_consent_accepted','true');localStorage.setItem('access_token','cookie-session');localStorage.setItem('user_role',role);},role);
  await context.routeWebSocket(/.*/,ws=>ws.close());
  await context.route('**/api/**',async route=>{
   const req=route.request(),url=new URL(req.url()),path=url.pathname;let data=[],status=200;
   if(path==='/api/users/me/')data=actor;
   else if(path.includes('admin_all_users'))data=url.searchParams.get('role')===ownerRole?[owner]:[];
   else if(path.includes('/subjects'))data=[{id:1,name:'Математика',is_active:true}];
   else if(path.includes('/work-types')||path.includes('/work_types'))data=[{id:1,name:'Контрольная',is_active:true}];
   else if(path.endsWith('/orders/orders/')&&req.method()==='POST') {
    posts.push(req.postDataJSON());await new Promise(resolve=>setTimeout(resolve,200));
    if(failNext){failNext=false;status=400;data={detail:'Тестовая ошибка публикации'};}
    else{created++;status=201;data={id:9800+created,title:'QA order',status:'new',client:delegated?owner:actor};}
   }else if(req.method()==='POST'&&path.includes('/orders/')){uploads++;status=201;data={id:9901,name:'task.txt'};}
   else if(path.includes('stats')||path.includes('statistics'))data={};
   else if(path.includes('unread'))data={count:0,unread_count:0};
   else if(path.includes('notifications')||path.includes('/orders/'))data={count:0,results:[]};
   await route.fulfill({status,contentType:'application/json',body:JSON.stringify(data)});
  });
  const page=await context.newPage();page.on('pageerror',e=>errors.push(e.message));
  page.on('framenavigated',frame=>{if(frame===page.mainFrame())navigations.push(new URL(frame.url()).pathname);});
  const path=role==='admin'?'/admin/dashboard?menu=create_for_client':role==='director'?'/admin/directordashboard':'/create-order';
  await page.goto(base+path);
  if(role==='director'){
   if(width<840)await page.locator('button').filter({has:page.locator('[aria-label="menu"]')}).first().click();
   await page.getByRole('menuitem').filter({hasText:/^Разместить задание$/}).click();
  }
  if(delegated){await page.getByRole('combobox',{name:'Найти клиента или эксперта'}).fill('qa_owner');await page.locator('.ant-select-item-option').filter({hasText:'qa_owner'}).first().click();}
  const startUrl=page.url();
  const fill=async()=>{
   await page.getByLabel('Название работы',{exact:true}).fill('Проверка публикации');
   await page.getByLabel('Описание работы',{exact:true}).fill('Подготовить подробное решение задачи по математике.');
   await page.locator('#work_type').click();await page.locator('.ant-select-item-option').filter({hasText:'Контрольная'}).first().click();
   await page.locator('#subject').click();await page.locator('.ant-select-item-option').filter({hasText:'Математика'}).first().click();
   await page.getByLabel('Стоимость (₽)',{exact:true}).fill('1100');
  };
  await fill();
  if(delegated)await page.locator('input[type=file]').setInputFiles({name:'task.txt',mimeType:'text/plain',buffer:Buffer.from('QA attachment')});
  const submit=page.getByRole('button',{name:'Создать заказ',exact:true});
  if(delegated){await submit.click();await page.getByText('Тестовая ошибка публикации',{exact:true}).waitFor();assert.equal(page.url(),startUrl);assert.equal(await page.getByLabel('Название работы',{exact:true}).inputValue(),'Проверка публикации');assert.equal(await page.getByText('Заказ опубликован',{exact:true}).count(),0);}
  await submit.click();
  if(delegated){
   await page.locator('.ant-alert-success').getByText('Заказ опубликован',{exact:true}).waitFor();
   await page.getByText('Все файлы загружены',{exact:true}).waitFor();
   assert.equal(page.url(),startUrl);assert.equal(await page.getByLabel('Название работы',{exact:true}).inputValue(),'');
   assert.equal(await page.evaluate(()=>localStorage.getItem('user_role')),role);assert.equal(posts.length,2);assert.equal(posts[1].on_behalf_of,owner.id);assert.equal(uploads,1);
   await fill();await submit.click();await page.getByText('Заказ №9802 создан. Вы остались в своём кабинете.',{exact:true}).waitFor();
   assert.equal(created,2);assert.equal(posts.length,3);assert.equal(uploads,1,'Previous attachments must not be uploaded again');assert.equal(page.url(),startUrl);
   assert(!navigations.some(path=>/^\/orders\/\d+/.test(path)),'Staff must never navigate into an order');assert.equal(errors.length,0,errors.join('\n'));
  }else{await page.waitForURL('**/orders/9801');assert.equal(posts.length,1);assert.equal(posts[0].on_behalf_of,undefined);}
  console.log('PASS',JSON.stringify({width,role,ownerRole,delegated,posts:posts.length,uploads}));await context.close();
 }
 }finally{await browser.close();}
})().catch(e=>{console.error(e);process.exit(1)});
