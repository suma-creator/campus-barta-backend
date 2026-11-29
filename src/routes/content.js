const express = require('express');
const { pool, withTx } = require('../db');
const { ApiError } = require('../errors');
const { audit } = require('../audit');
const admin = express.Router(), student = express.Router(), teacher = express.Router();
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const TYPES = ['question_paper','lecture_note','slide','lab_manual','assignment','reference'];
const CATEGORIES = ['academic','exam','admission','general'];

admin.get('/attendance-scale', async (req,res)=>{
 const {rows}=await pool.query('select min_percent,marks from attendance_scale order by min_percent desc');
 res.json({scale:rows});
});
admin.post('/attendance-scale',async(req,res)=>{
 const items=req.body?.scale;
 if(!Array.isArray(items)||items.length<2||items.length>20)throw new ApiError(400,'Invalid attendance scale');
 const values=items.map(x=>({min_percent:Number(x.min_percent),marks:Number(x.marks)}));
 if(values.some(x=>!Number.isFinite(x.min_percent)||x.min_percent<0||x.min_percent>100||!Number.isFinite(x.marks)||x.marks<0||x.marks>30)||
 new Set(values.map(x=>x.min_percent)).size!==values.length||!values.some(x=>x.min_percent===0))throw new ApiError(400,'Thresholds must be unique, include 0%, and marks must be 0-30');
 values.sort((a,b)=>b.min_percent-a.min_percent);
 await withTx(async tx=>{const before=await tx.query('select min_percent,marks from attendance_scale order by min_percent desc');await tx.query('delete from attendance_scale');for(const x of values)await tx.query('insert into attendance_scale(min_percent,marks) values($1,$2)',[x.min_percent,x.marks]);await audit(tx,req.user.id,'attendance.scale.update','attendance_scale','default',before.rows,values);});
 res.json({ok:true,scale:values});
});
admin.get('/resources',async(req,res)=>{
 const status=req.query.status||'pending';if(!['pending','approved','rejected','all'].includes(status))throw new ApiError(400,'Invalid status');
 const {rows}=await pool.query(`select r.*,u.name as uploader_name,u.login_id,c.code as course_code,c.title as course_title from study_resources r join users u on u.id=r.uploader_id left join courses c on c.id=r.course_id where ($1='all' or r.status=$1) order by r.created_at desc limit 300`,[status]);res.json({resources:rows});
});
admin.post('/resources/:id/review',async(req,res)=>{
 if(!UUID.test(req.params.id)||!['approved','rejected'].includes(req.body?.decision))throw new ApiError(400,'Invalid review request');
 await withTx(async tx=>{const old=await tx.query('select * from study_resources where id=$1 for update',[req.params.id]);if(!old.rows[0])throw new ApiError(404,'Resource not found');if(old.rows[0].status!=='pending')throw new ApiError(409,'Resource already reviewed');
 const {rows}=await tx.query('update study_resources set status=$2,reviewed_by=$3,reviewed_at=now(),review_note=$4,updated_at=now() where id=$1 returning *',[req.params.id,req.body.decision,req.user.id,req.body.note||null]);await audit(tx,req.user.id,'resource.review','study_resource',req.params.id,old.rows[0],rows[0]);});
 res.json({ok:true});
});
admin.get('/resource-reports',async(req,res)=>{const {rows}=await pool.query('select rp.*,r.title as resource_title,u.name as reporter_name from study_resource_reports rp join study_resources r on r.id=rp.resource_id join users u on u.id=rp.reporter_id order by rp.created_at desc');res.json({reports:rows});});
admin.post('/resource-reports/:id/resolve',async(req,res)=>{
 if(!UUID.test(req.params.id)||!['resolved','dismissed'].includes(req.body?.status))throw new ApiError(400,'Invalid report resolution');
 const {rows}=await pool.query('update study_resource_reports set status=$2 where id=$1 returning *',[req.params.id,req.body.status]);if(!rows[0])throw new ApiError(404,'Report not found');await audit(pool,req.user.id,'resource.report.review','study_resource_report',req.params.id,null,rows[0]);res.json({ok:true});
});
admin.get('/notices',async(req,res)=>{const {rows}=await pool.query('select * from official_notices order by pinned desc,published_at desc');res.json({notices:rows});});
admin.post('/notices',async(req,res)=>{
 const b=req.body||{},title=typeof b.title==='string'?b.title.trim():'',body=typeof b.body==='string'?b.body.trim():'';
 if(title.length<3||title.length>180||!body||body.length>10000||!CATEGORIES.includes(b.category))throw new ApiError(400,'Invalid notice title, body or category');
 const dept=b.department_id||null,batch=b.batch||null,url=b.attachment_url||null;
 if(dept&&!UUID.test(dept))throw new ApiError(400,'Invalid department');if(batch&&batch!=='2022-23')throw new ApiError(400,'Unsupported batch');if(url&&!/^https?:\/\//i.test(url))throw new ApiError(400,'Invalid attachment URL');
 if(dept){const d=await pool.query("select id from departments where id=$1 and code='ICT'",[dept]);if(!d.rows[0])throw new ApiError(400,'Only ICT department supported');}
 const {rows}=await pool.query('insert into official_notices(title,body,category,department_id,batch,attachment_url,attachment_name,published_by) values($1,$2,$3,$4,$5,$6,$7,$8) returning *',[title,body,b.category,dept,batch,url,b.attachment_name||null,req.user.id]);
 await audit(pool,req.user.id,'notice.publish','official_notice',rows[0].id,null,rows[0]);res.status(201).json({ok:true,notice:rows[0]});
});
admin.post('/notices/:id/pin',async(req,res)=>{if(!UUID.test(req.params.id)||typeof req.body?.pinned!=='boolean')throw new ApiError(400,'Invalid pin request');const {rows}=await pool.query('update official_notices set pinned=$2,updated_at=now() where id=$1 returning *',[req.params.id,req.body.pinned]);if(!rows[0])throw new ApiError(404,'Notice not found');await audit(pool,req.user.id,'notice.pin','official_notice',req.params.id,null,rows[0]);res.json({ok:true});});
admin.post('/users/:id/assign-cr',async(req,res)=>{
 if(!UUID.test(req.params.id)||req.body?.batch!=='2022-23'||typeof req.body?.section!=='string'||!req.body.section.trim())throw new ApiError(400,'Invalid CR assignment');
 const u=await pool.query("select id,department_id,batch,section from users where id=$1 and role='student' and status='active' and department_id=(select id from departments where code='ICT')",[req.params.id]);if(!u.rows[0])throw new ApiError(404,'Active ICT student not found');
 if(u.rows[0].batch!=='2022-23'||u.rows[0].batch!==req.body.batch||u.rows[0].section!==req.body.section.trim())throw new ApiError(400,'CR must be assigned to the student\'s own batch and section');
 await pool.query("insert into special_user_roles(user_id,role,department_id,batch,section,assigned_by) values($1,'cr',$2,'2022-23',$3,$4) on conflict do nothing",[req.params.id,u.rows[0].department_id,req.body.section.trim(),req.user.id]);
 await audit(pool,req.user.id,'role.cr.assign','special_user_role',req.params.id,null,{batch:'2022-23',section:req.body.section.trim()});res.json({ok:true});
});

student.get('/curriculum',async(req,res)=>{
 const sem=req.query.semester_no==null?null:Number(req.query.semester_no);if(sem!==null&&(!Number.isInteger(sem)||sem<1||sem>8))throw new ApiError(400,'Semester must be 1-8');
 const {rows}=await pool.query(`select d.id as department_id,d.name as department_name,c.id,c.code,c.title,c.course_type,c.credit,c.semester_no from users u join departments d on d.id=u.department_id join courses c on c.department_id=d.id where u.id=$1 and ($2::int is null or c.semester_no=$2) order by c.semester_no,c.code`,[req.user.id,sem]);
 const groups=new Map();for(const row of rows){if(!groups.has(row.semester_no))groups.set(row.semester_no,{semester_no:row.semester_no,courses:[],total_credits:0});const g=groups.get(row.semester_no);g.courses.push(row);g.total_credits=Number((g.total_credits+Number(row.credit)).toFixed(2));}
 res.json({department_id:rows[0]?.department_id||null,department:rows[0]?.department_name||'ICT',semesters:[...groups.values()]});
});
async function submitResource(req,res,isTeacher){
 const b=req.body||{},title=typeof b.title==='string'?b.title.trim():'',type=b.resource_type,url=b.file_url||b.reference_url;
 if(title.length<3||title.length>180||!TYPES.includes(type)||typeof url!=='string'||!/^https?:\/\//i.test(url)||b.permission_confirmed!==true)throw new ApiError(400,'Valid resource details, URL and sharing permission confirmation are required');
 let dept,batch,section,semester,courseId=b.course_id||null;
 if(isTeacher){
  if(!UUID.test(courseId||''))throw new ApiError(400,'Assigned course_id is required');
  const a=await pool.query("select c.department_id,c.semester_no,a.batch from course_assignments a join courses c on c.id=a.course_id where a.teacher_id=$1 and a.course_id=$2 and a.role='course_teacher'",[req.user.id,courseId]);
  if(!a.rows[0])throw new ApiError(403,'Only assigned course teachers may upload to their courses');dept=a.rows[0].department_id;batch=a.rows[0].batch;semester=a.rows[0].semester_no;
 }else{
  const u=await pool.query('select department_id,batch,section from users where id=$1',[req.user.id]);dept=u.rows[0].department_id;batch=u.rows[0].batch;section=u.rows[0].section;
  if(b.department_id!==dept)throw new ApiError(400,'Department must match your account');
  if(courseId){if(!UUID.test(courseId))throw new ApiError(400,'Invalid course ID');const e=await pool.query('select 1 from enrollments where student_id=$1 and course_id=$2',[req.user.id,courseId]);if(!e.rows[0])throw new ApiError(403,'Only enrolled courses allowed');}
  semester=b.semester_no||null;
 }
 const dupe=await pool.query(`select id from study_resources where status<>'rejected' and ((file_url is not null and file_url=$1) or (reference_url is not null and reference_url=$2) or ($3::text is not null and content_hash=$3)) limit 1`,[b.file_url||null,b.reference_url||null,b.content_hash||null]);
 if(dupe.rows[0])throw new ApiError(409,'Possible duplicate resource');
 const {rows}=await pool.query(`insert into study_resources(uploader_id,department_id,course_id,semester_no,batch,section,resource_type,title,description,academic_year,exam_type,file_url,reference_url,file_name,mime_type,file_size_bytes,content_hash,permission_confirmed)
 values($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,true) returning id,status`,
 [req.user.id,dept,courseId,semester,batch,section,type,title,b.description||null,b.academic_year||null,b.exam_type||null,b.file_url||null,b.reference_url||null,b.file_name||null,b.mime_type||null,b.file_size_bytes||null,b.content_hash||null]);
 await audit(pool,req.user.id,'resource.upload','study_resource',rows[0].id,null,{title,type});res.status(201).json({ok:true,resource:rows[0]});
}
student.post('/resources',(req,res)=>submitResource(req,res,false));
teacher.post('/resources',(req,res)=>submitResource(req,res,true));
student.get('/resources',async(req,res)=>{
 const {q,type,semester_no,course_id}=req.query;const sem=semester_no?Number(semester_no):null;
 const {rows}=await pool.query(`select r.id,r.title,r.description,r.resource_type,r.academic_year,r.exam_type,r.file_url,r.reference_url,r.file_name,r.created_at,c.code as course_code,u.name as uploader_name,exists(select 1 from study_resource_bookmarks b where b.resource_id=r.id and b.user_id=$1) as bookmarked from study_resources r left join courses c on c.id=r.course_id left join users u on u.id=r.uploader_id where r.status='approved' and r.department_id=(select department_id from users where id=$1) and ($2::text is null or r.title ilike '%'||$2||'%' or r.description ilike '%'||$2||'%' or c.code ilike '%'||$2||'%') and ($3::text is null or r.resource_type=$3) and ($4::int is null or r.semester_no=$4) and ($5::uuid is null or r.course_id=$5) order by r.created_at desc limit 200`,[req.user.id,q||null,type||null,sem,course_id||null]);res.json({resources:rows});
});
student.post('/resources/:id/bookmark',async(req,res)=>{if(!UUID.test(req.params.id)||typeof req.body?.saved!=='boolean')throw new ApiError(400,'Invalid bookmark');if(req.body.saved)await pool.query("insert into study_resource_bookmarks(resource_id,user_id) select id,$2 from study_resources where id=$1 and status='approved' on conflict do nothing",[req.params.id,req.user.id]);else await pool.query('delete from study_resource_bookmarks where resource_id=$1 and user_id=$2',[req.params.id,req.user.id]);res.json({ok:true,saved:req.body.saved});});
student.post('/resources/:id/report',async(req,res)=>{const reason=typeof req.body?.reason==='string'?req.body.reason.trim():'';if(!UUID.test(req.params.id)||reason.length<5||reason.length>500)throw new ApiError(400,'Invalid report');await pool.query("insert into study_resource_reports(resource_id,reporter_id,reason) select id,$2,$3 from study_resources where id=$1 and status='approved' on conflict do nothing",[req.params.id,req.user.id,reason]);res.status(201).json({ok:true});});
student.get('/notices',async(req,res)=>{const {rows}=await pool.query(`select n.* from official_notices n join users u on u.id=$1 where (n.department_id is null or n.department_id=u.department_id) and (n.batch is null or n.batch=u.batch) order by n.pinned desc,n.published_at desc limit 200`,[req.user.id]);res.json({notices:rows});});
student.get('/class-announcements',async(req,res)=>{const {rows}=await pool.query(`select a.*,u.name as author_name from class_announcements a join users u on u.id=a.author_id join users viewer on viewer.id=$1 where a.department_id=viewer.department_id and a.batch=viewer.batch and a.section=viewer.section and a.status='published' order by a.created_at desc limit 200`,[req.user.id]);res.json({announcements:rows});});
student.post('/class-announcements',async(req,res)=>{
 const {title,body,announcement_type}=req.body||{};if(typeof title!=='string'||title.trim().length<3||title.trim().length>120||typeof body!=='string'||!body.trim()||body.trim().length>2000||!['class_cancelled','quiz','assignment','deadline','room_change','general'].includes(announcement_type))throw new ApiError(400,'Invalid announcement');
 const u=(await pool.query('select department_id,batch,section from users where id=$1',[req.user.id])).rows[0];
 const cr=await pool.query("select 1 from special_user_roles where user_id=$1 and role='cr' and department_id=$2 and batch=$3 and section=$4",[req.user.id,u.department_id,u.batch,u.section]);if(!cr.rows[0])throw new ApiError(403,'Only the assigned CR can post');
 const {rows}=await pool.query('insert into class_announcements(author_id,department_id,batch,section,title,body,announcement_type) values($1,$2,$3,$4,$5,$6,$7) returning *',[req.user.id,u.department_id,u.batch,u.section,title.trim(),body.trim(),announcement_type]);
 await audit(pool,req.user.id,'class.announcement.create','class_announcement',rows[0].id,null,rows[0]);res.status(201).json({ok:true,announcement:rows[0]});
});
student.post('/class-announcements/:id/report',async(req,res)=>{const reason=typeof req.body?.reason==='string'?req.body.reason.trim():'';if(!UUID.test(req.params.id)||reason.length<5||reason.length>500)throw new ApiError(400,'Invalid report');await pool.query("insert into class_announcement_reports(announcement_id,reporter_id,reason) select id,$2,$3 from class_announcements where id=$1 and status='published' on conflict do nothing",[req.params.id,req.user.id,reason]);res.status(201).json({ok:true});});

student.post('/class-announcements/:id/remove',async(req,res)=>{
 if(!UUID.test(req.params.id))throw new ApiError(400,'Invalid announcement ID');
 const {rows}=await pool.query("update class_announcements set status='removed',updated_at=now() where id=$1 and author_id=$2 and status='published' returning *",[req.params.id,req.user.id]);
 if(!rows[0])throw new ApiError(404,'Your active announcement was not found');
 await audit(pool,req.user.id,'class.announcement.remove','class_announcement',req.params.id,rows[0],{status:'removed'});
 res.json({ok:true});
});
admin.get('/users/students-for-cr',async(req,res)=>{
 const {rows}=await pool.query("select u.id,u.login_id,u.name,u.email,u.batch,u.section,exists(select 1 from special_user_roles r where r.user_id=u.id and r.role='cr' and r.batch=u.batch and r.section=u.section) as is_cr from users u where u.role='student' and u.status='active' and u.batch='2022-23' and u.department_id=(select id from departments where code='ICT') order by u.login_id");
 res.json({students:rows});
});


teacher.get('/library/resources',async(req,res)=>{
 const {rows}=await pool.query(`select r.id,r.title,r.description,r.resource_type,r.academic_year,r.exam_type,r.file_url,r.reference_url,r.file_name,r.created_at,c.code as course_code,u.name as uploader_name
 from study_resources r left join courses c on c.id=r.course_id left join users u on u.id=r.uploader_id
 where r.status='approved' and r.department_id=(select department_id from users where id=$1)
 and (r.course_id is null or exists(select 1 from course_assignments a where a.teacher_id=$1 and a.course_id=r.course_id and a.role='course_teacher'))
 order by r.created_at desc limit 200`,[req.user.id]);res.json({resources:rows});
});

module.exports={admin,student,teacher};
