namespace studenthub_nov;

using {cuid,managed} from '@sap/cds/common';


entity Student : managed {
  key ID: UUID;
  Name: String(20);
  Email: String(100);
  department: String(50);
  status: String(20);
  bpNumber: String(20);

  enrollments : Composition of many Enrollments
    on enrollments.student = $self;
}

entity Enrollments : cuid, managed {
  student : Association to Student;
  course  : Association to Course;
}

entity Course : managed {
  key code     : String(10);
  title        : String(100);
  credits      : Integer;
  capacity     : Integer;
  teacher      : String(100);
}

// Advice returned by an approved external agent. This is deliberately separate
// from Student/Course state: it is untrusted input, never a business decision.
entity ExternalAgentAdvice : managed {
  key ID          : UUID;
  student_ID      : UUID;
  correlationId   : String(64);
  summary         : String(1000);
  recommendations : LargeString;
  confidence      : Decimal(3, 2);
  source          : String(200);
  trust           : String(30) default 'UNTRUSTED_EXTERNAL';
}

// Append-only call audit for the external-agent integration.
entity ExternalAgentAudit : managed {
  key ID         : UUID;
  student_ID     : UUID;
  correlationId  : String(64);
  outcome        : String(20);
  source         : String(200);
  errorCode      : String(50);
  errorMessage   : String(500);
}