const { chromium } = require('playwright');
const fs = require('fs');
const assert = require('assert');
const user = {id: 900001, username: 'finance-test', display_username:'Тест', role:'partner', email:'test@example.test', is_active:true};
const rows = Array.from({length:15},(_,i)=>({id:i+1,amount:50,referral:'Тестовый клиент',earning_type:'registration',created_at:'2026-10-01T12:00:00+03:00',is_paid:true}));
const reserve = {id:-1,order_id:621,amount:531.25,referral:'Тестовый клиент',earning_type:'order',created_at:'2026-10-02T12:00:00+03:00',is_paid:false,is_frozen:true,expected_commission:1062.5,unfunded_commission:531.25};
const september={id:100,order_id:600,amount:125,referral:'Тестовый клиент',earning_type:'order',created_at:'2026-09-30T12:00:00+03:00',is_paid:true,is_frozen:false};
function dashboard(params) {
 const filtered=params.has('start_date');
 return {
  partner_info:{referral_code:'TEST',commission_rate:25,total_referrals:1,active_referrals:1,total_earnings:filtered?750:875,pending_balance:0,expected_income:531.25},
  financial_summary:{earned_total:filtered?750:875,order_income:filtered?0:125,bonuses:750,reserved:531.25,unfunded:531.25},
  period:{start_date:params.get('start_date'),end_date:params.get('end_date'),timezone:'Europe/Moscow',reserve_basis:'current_state_by_settlement_creation'},
  referrals:[],recent_earnings:[reserve,...rows,...(filtered?[]:[september])],
  monthly_history:[{month:'2026-10-01',total:750}]
 };
}
(async()=>{
 const browser=await chromium.launch({headless:true,args:['--no-sandbox']});
 const results=[];
 for(const width of [1440,390]){
  const context=await browser.newContext({viewport:{width,height:1000}});
  const page=await context.newPage(); const errors=[]; const queries=[];
  page.on('pageerror',e=>errors.push(e.message));
  await context.addInitScript(()=>{localStorage.setItem('access_token','cookie-session');localStorage.setItem('user_role','partner');});
  await context.route('**/api/**', async route=>{
   const url=new URL(route.request().url()); let data={};
   if(url.pathname.includes('partner_dashboard')){queries.push(url.searchParams.toString()); data=dashboard(url.searchParams);}
   else if(url.pathname.endsWith('/me/') || url.pathname.includes('/profile')) data=user;
   else if(url.pathname.includes('notifications')) data={count:0,results:[]};
   else data=[];
   await route.fulfill({status:200,contentType:'application/json',body:JSON.stringify(data)});
  });
  await page.goto('http://finance-preview-20261003/partner',{waitUntil:'networkidle'});
  console.log('PAGE',width,page.url(),(await page.locator('body').innerText()).slice(0,1200),'ERRORS',errors);
  if(width<768) {
   await page.locator('button').filter({has:page.locator('[aria-label="menu"]')}).click();
  }
  await page.getByRole('menuitem',{name:/Статистика/}).click();
  await page.getByText('В резерве, не к выводу',{exact:true}).waitFor();
  assert(await page.getByText('#621',{exact:true}).count()===1);
  assert(await page.getByText('#600',{exact:true}).count()===1);
  let inputs=page.locator('.ant-picker-input input');
  await inputs.nth(0).fill('01.10.2026');await inputs.nth(0).press('Enter');
  await inputs.nth(1).fill('02.10.2026');await inputs.nth(1).press('Enter');
  await page.getByRole('heading',{name:'Выберите период'}).click();
  await page.waitForFunction(()=>document.body.innerText.includes('Начислено за период'));
  await page.waitForTimeout(500);
  assert(queries.some(q=>q.includes('start_date=2026-10-01')&&q.includes('end_date=2026-10-02')),JSON.stringify(queries));
  assert(await page.getByText('#600',{exact:true}).count()===0,'September row remained');
  assert(await page.getByText('#621',{exact:true}).count()===1);
  assert(await page.getByText('Начислено за период',{exact:true}).count()===1);
  assert(errors.length===0,errors.join('\n'));
  await page.screenshot({path:`/artifacts/partner-${width}.png`,fullPage:true});
  results.push({viewport:width,periodQueries:queries,errors,passed:true});
  await context.close();
 }
 for(const width of [1440,390]){
  const context=await browser.newContext({viewport:{width,height:1000}});
  const page=await context.newPage();const errors=[];
  page.on('pageerror',e=>errors.push(e.message));
  await context.route('**/api/**',async route=>{
   const path=new URL(route.request().url()).pathname;let data=[];
   if(path.endsWith('/me/'))data={...user,role:'director'};
   else if(path.includes('finance-summary'))data={
    topups:{total:500,count:1},withdrawals:{total:0,count:0},refunds:{total:0,count:0},
    withdrawal_requests:{total:1354.37,count:1},pending_withdrawals:{total:0,count:0},
    rejected_withdrawals:{total:1354.37,count:1},withdrawal_returns:{total:1354.37,count:1}
   };
   else if(path.includes('client-statistics'))data={
    registered_clients:1,clients_with_orders:1,clients_without_orders:0,conversion_rate:100,
    total_orders:1,completed_orders:0,cancelled_orders:0,average_order_value:null,
    average_completed_order_value:null,priced_orders:0
   };
   else if(path.includes('net-profit'))data={total:0,income:0,expert_payments:0,daily_data:[]};
   await route.fulfill({status:200,contentType:'application/json',body:JSON.stringify(data)});
  });
  await page.goto('http://finance-preview-20261003/admin/directordashboard',{waitUntil:'networkidle'});
  async function menu(name){
   const item=page.getByRole('menuitem',{name});
   if(width<768)await page.locator('button').filter({has:page.locator('[aria-label="menu"]')}).click();
   await item.click();
  }
  await menu(/Финансовая статистика/);
  await page.getByText('Выплачено по заявкам',{exact:true}).waitFor();
  const amount=async title=>Number((await page.locator('.ant-statistic').filter({
    has:page.getByText(title,{exact:true})}).locator('.ant-statistic-content-value').innerText()).replace(/,/g,''));
  assert(await amount('Выплачено по заявкам')===0);
  assert(await amount('Возвраты отклонённых выводов')===1354.37);
  assert(await amount('Пополнения без возвратов выводов')===500);
  await page.screenshot({path:`/artifacts/director-finance-${width}.png`,fullPage:true});
  await menu(/Статистика клиентов/);
  await page.getByText('Нет данных',{exact:true}).first().waitFor();
  assert(await page.getByText('Нет данных',{exact:true}).count()===2);
  await page.screenshot({path:`/artifacts/director-clients-${width}.png`,fullPage:true});
  assert(errors.length===0,errors.join('\n'));
  results.push({role:'director',viewport:width,errors,passed:true});
  await context.close();
 }
 await browser.close();
 fs.writeFileSync('/artifacts/browser-results.json',JSON.stringify(results,null,2));
 console.log(JSON.stringify(results));
})().catch(e=>{console.error(e);process.exit(1)});
