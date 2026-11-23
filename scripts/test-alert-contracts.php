<?php
declare(strict_types=1);
require __DIR__ . '/stabilization-test-helper.php';
$f=new SmartflowStabilizationFixture();$db=$f->db;
try {
    $f->user(201,'alerts_staff',1);$f->user(202,'alerts_head',1,'head');$f->user(203,'alerts_admin',4,'admin');$f->user(204,'alerts_budget',3);$f->user(205,'other_admin',1,'admin');
    $f->startServers();
    $staff=$f->login('alerts_staff');$head=$f->login('alerts_head');$admin=$f->login('alerts_admin');
    $f->check($f->call('accountant-alerts.php')[0]===401,'municipal alerts require a session');
    foreach(['staff'=>$staff,'head'=>$head]as$role=>$token)$f->check($f->call('accountant-alerts.php',$token)[0]===403,"$role cannot read municipal alerts");
    $f->check($f->call('accountant-alerts.php',$f->login('other_admin'))[0]===200,'non-Accounting administrator retains municipal alert access');
    $doc=$db->prepare('INSERT INTO documents(id,title,type,origin_office_id,created_by,due_at) VALUES(?,?,"Others: Review",3,204,?)');
    $mv=$db->prepare('INSERT INTO movements(document_id,office_id,status,user_id,scanned_at) VALUES(?,3,"IN",204,?)');
    for($i=1;$i<=100;$i++){$id=sprintf('DOC-1900-%06d',$i);$doc->execute([$id,'Synthetic not due '.$i,null]);$mv->execute([$id,date('Y-m-d H:i:s',time()-7200)]);}
    $doc->execute(['DOC-1900-900001','Synthetic overdue after quiet folders',date('Y-m-d H:i:s',time()-600)]);$mv->execute(['DOC-1900-900001',date('Y-m-d H:i:s',time()-3600)]);
    [$status,$body]=$f->call('accountant-alerts.php',$admin);
    $f->check($status===200&&array_column($body['alerts'],'document_id')===['DOC-1900-900001'],'municipal alert cohort includes overdue folder after 100 earlier non-alert rows');
    $f->check($f->call('alerts-list.php?office_id=3',$staff)[0]===403,'office alert cross-office permission remains restricted');
    for($i=1;$i<=105;$i++){$id=sprintf('DOC-1901-%06d',$i);$doc->execute([$id,'Synthetic due '.$i,date('Y-m-d H:i:s',time()-600)]);$mv->execute([$id,date('Y-m-d H:i:s',time()-1800)]);}
    [$status,$body]=$f->call('accountant-alerts.php',$admin);
    $f->check($status===200&&count($body['alerts'])===106,'municipal alerts return the complete qualifying cohort beyond 100');
    $db->exec("INSERT INTO processing_thresholds(office_id,document_type,max_hours,out_unconfirmed_hours) VALUES(3,'Others: Rule',3,2)");
    $db->exec("INSERT INTO documents(id,title,type,origin_office_id,created_by) VALUES('DOC-1902-000001','Synthetic IN limit','Others: Rule',3,204),('DOC-1902-000002','Synthetic OUT limit','Others: Rule',3,204)");
    $db->exec("INSERT INTO movements(document_id,office_id,status,user_id,scanned_at,destination_office_id) VALUES('DOC-1902-000001',3,'IN',204,DATE_SUB(NOW(),INTERVAL 4 HOUR),NULL),('DOC-1902-000002',3,'OUT',204,DATE_SUB(NOW(),INTERVAL 3 HOUR),1)");
    [$status,$body]=$f->call('accountant-alerts.php',$admin);$rules=array_column($body['alerts'],null,'document_id');
    $f->check($status===200&&$rules['DOC-1902-000001']['max_hours']===3&&$rules['DOC-1902-000001']['kind']==='delayed','complete alert cohort retains configured processing limits');
    $f->check($rules['DOC-1902-000002']['max_hours']===2&&$rules['DOC-1902-000002']['kind']==='unconfirmed','complete alert cohort retains distinct receipt limits');
    // The receiving office is told about a folder sent to it and not yet received, under the same receipt limit the sender sees.
    $db->exec("INSERT INTO documents(id,title,type,origin_office_id,created_by) VALUES('DOC-1904-000001','Synthetic just sent','Others: Rule',3,204),('DOC-1904-000002','Synthetic received late','Others: Rule',3,204),('DOC-1904-000003','Synthetic sent to another office','Others: Rule',3,204)");
    $db->exec("INSERT INTO movements(document_id,office_id,status,user_id,scanned_at,destination_office_id) VALUES('DOC-1904-000001',3,'OUT',204,DATE_SUB(NOW(),INTERVAL 1 HOUR),1),('DOC-1904-000002',3,'OUT',204,DATE_SUB(NOW(),INTERVAL 5 HOUR),1),('DOC-1904-000002',1,'IN',201,DATE_SUB(NOW(),INTERVAL 4 HOUR),NULL),('DOC-1904-000003',3,'OUT',204,DATE_SUB(NOW(),INTERVAL 5 HOUR),2)");
    [$status,$body]=$f->call('alerts-list.php?office_id=1',$staff);$incoming=array_column($body['alerts']??[],null,'document_id');
    $f->check($status===200&&isset($incoming['DOC-1902-000002'])&&$incoming['DOC-1902-000002']['kind']==='unconfirmed'&&($incoming['DOC-1902-000002']['incoming']??false)===true,'the receiving office gets a Receipt not recorded alert for a folder sent to it and not received');
    $f->check(str_contains($incoming['DOC-1902-000002']['detail']??'','Sent to your office from')&&str_contains($incoming['DOC-1902-000002']['title']??'','Waiting for your office')&&($incoming['DOC-1902-000002']['max_hours']??0)===2,'the incoming alert says who sent it and uses the receipt limit of the sending office');
    $f->check(!isset($incoming['DOC-1904-000001']),'a folder sent less than the receipt limit ago is not yet an alert');
    $f->check(!isset($incoming['DOC-1904-000002'])&&!isset($incoming['DOC-1904-000003']),'a received folder and a folder sent to another office are not alerts for this office');
    $f->check($f->call('alerts-list.php?office_id=3',$staff)[0]===403,'the incoming alert does not widen the office-only permission');
    [$status,$body]=$f->call('alerts-list.php?office_id=3',$admin);$sender=array_column($body['alerts']??[],null,'document_id');
    $f->check($status===200&&isset($sender['DOC-1902-000002'])&&($sender['DOC-1902-000002']['incoming']??false)===false,'the sending office still sees its own alert and it is not marked incoming');
    // Notices beside the alerts: a request waiting for the office, an answer to the person's own request, sign-ups for administrators.
    $req=$db->prepare("INSERT INTO document_requests(request_code,document_category,requested_by,requester_office_id,requester_role,handler_office_id,purpose,status,reviewed_at,created_at) VALUES(?,?,?,?,?,?,?,?,?,NOW())");
    $req->execute(['REQ-9001-0001','general',204,3,'staff',1,'Synthetic request waiting','pending',null]);
    $req->execute(['REQ-9001-0002','general',201,1,'staff',3,'Synthetic request accepted','approved',date('Y-m-d H:i:s',time()-86400)]);
    $req->execute(['REQ-9001-0003','general',201,1,'staff',3,'Synthetic request answered long ago','rejected',date('Y-m-d H:i:s',time()-86400*10)]);
    $db->exec("INSERT INTO signup_requests(request_code,full_name,username,password_hash,office_id,requested_role,status) VALUES('SIGN-9001','Synthetic Applicant','synthetic_applicant','x',1,'staff','pending')");
    [$status,$body]=$f->call('alerts-list.php?office_id=1',$staff);$types=array_column($body['notices']??[],'type','request_code');
    $f->check($status===200&&($types['REQ-9001-0001']??'')==='request_new','a request waiting for the office is a notice for its staff');
    $f->check(($types['REQ-9001-0002']??'')==='request_update'&&!isset($types['REQ-9001-0003']),'an answer to your own request shows for seven days, not longer');
    $f->check(!in_array('signup_pending',array_column($body['notices']??[],'type'),true),'staff are not told about sign-ups');
    [$status,$body]=$f->call('alerts-list.php?office_id=3',$admin);$mine=array_column($body['notices']??[],'type');
    $f->check($status===200&&in_array('signup_pending',$mine,true)&&!in_array('request_new',$mine,true),'an administrator sees waiting sign-ups, and only requests for their own office');
    [$status,$body]=$f->call('accountant-alerts.php',$admin);
    $f->check($status===200&&in_array('signup_pending',array_column($body['notices']??[],'type'),true),'the municipal alert list carries the notices too');
    $f->check(($f->call('alerts-list.php?office_id=1',$staff)[1]['notices'][0]['request_id']??0)>0,'a notice carries the request id for opening it');
    $db->exec("DELETE FROM document_requests WHERE request_code LIKE 'REQ-9001-%'");$db->exec("DELETE FROM signup_requests WHERE request_code='SIGN-9001'");
    $db->exec("DELETE FROM movements WHERE document_id LIKE 'DOC-1904-%'");$db->exec("DELETE FROM documents WHERE id LIKE 'DOC-1904-%'");
    $indexes=$db->query("SHOW INDEX FROM movements WHERE Column_name='destination_office_id' AND Seq_in_index=1")->fetchAll();
    $f->check(count($indexes)===1,'fresh source schema has one destination lookup index');
    $db->exec('ALTER TABLE movements DROP INDEX idx_movements_destination');
    $f->check($f->call('auth-session.php',$admin)[0]===200,'bootstrap repairs an existing destination column without its index');
    $f->check(count($db->query("SHOW INDEX FROM movements WHERE Column_name='destination_office_id' AND Seq_in_index=1")->fetchAll())===1,'repaired destination index is installed once');
    $f->check($f->call('auth-session.php',$admin)[0]===200&&count($db->query("SHOW INDEX FROM movements WHERE Column_name='destination_office_id' AND Seq_in_index=1")->fetchAll())===1,'repeat bootstrap preserves the existing index');
    $db->exec("UPDATE documents SET filed_at=NOW(),filed_by=204 WHERE id='DOC-1900-900001'");
    $db->exec("INSERT INTO documents(id,title,type,origin_office_id,created_by) VALUES('DOC-1903-000001','Synthetic computed route completion','Collection Receipt',5,204)");
    $db->exec("INSERT INTO movements(document_id,office_id,status,user_id,scanned_at,destination_office_id) VALUES('DOC-1903-000001',5,'IN',204,DATE_SUB(NOW(),INTERVAL 4 HOUR),NULL),('DOC-1903-000001',5,'OUT',204,DATE_SUB(NOW(),INTERVAL 3 HOUR),4),('DOC-1903-000001',4,'IN',203,DATE_SUB(NOW(),INTERVAL 2 HOUR),NULL)");
    [$status,$page]=$f->call('office-documents.php?scope=municipal&limit=25&tray=completed',$admin);
    $rows=array_column($page['documents']??[],null,'id');
    $f->check($status===200&&!empty($rows['DOC-1900-900001']['filed_at']),'authorized tray rows retain explicit filing timestamp');
    $f->check($rows['DOC-1903-000001']['trail_complete']===true&&$rows['DOC-1903-000001']['filed_at']===null,'computed route completion does not invent explicit filing evidence');
    [$status,$page]=$f->call('office-documents.php?limit=25&tray=in_office',$staff);
    $f->check($status===200&&($page['documents']??null)===[],'additive filing evidence does not widen staff tray scope');
    $f->assertCopies();
}finally{$f->close();}
echo "{$f->checks} isolated alert/schema contracts passed\n";
