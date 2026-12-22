using {studenthub_nov as DB} from '../db/schema';

@requires: ['User', 'Manager', 'Admin']
service StudentService {

  @restrict:[
    {
      grant: ['READ', 'getAverageCredits', 'getEnrolledCourses'],
      to: ['User', 'Manager']
    },{
      grant: ['graduateStudent'],
      to: ['Manager']
    },{

      grant: '*',
      to: ['Admin']
    }
  ]
  entity Students    as projection on DB.Student
    actions {
      action   changeDepartment(Department: String) returns Students;

      //bound function to read the information about enrolled courses for a student
      function getEnrolledCourses()                 returns array of Courses;

      //covert the stautes of a student to graduated
      @requires: ['Manager', 'Admin']
      action   graduateStudent()                           returns Students;

      //delete a student
      @requires: ['Admin']
      action   deleteStudent()                      returns Boolean;

      //enroll a student into a course
      action   enrollToCourse(courseCode: String)   returns Courses;

      //remove a student from a course
      action   dropCourse(courseCode: String)       returns Boolean;

      //change the status of a student to suspended
      action   suspendStudent()                     returns Students;

      //reactivate a suspended student
      action   activateStudent()                    returns Students;

      //average credits of all courses the student is enrolled in
      function getAverageCredits()                  returns Decimal(4, 1);
    }


@restrict:[
  {
    grant: ['READ', 'UPDATE'],
    to: ['User', 'Manager']
  },{

    grant: '*',
    to: ['Admin']
  }
]
  entity Enrollments as projection on DB.Enrollments;



@restrict:[
  {
    grant: 'READ',
    to: ['User', 'Manager']
  },{

    grant: '*',
    to: ['Admin']
  }
]
  entity Courses     as projection on DB.Course;

//unbound actions to create and update a student
  @requires: ['Admin']
  action updateStudent(name: String,
                       email: String,
                       department: String,
                       status: String,
                       ID: String,
                       bpNumber: String) returns Students;

  @requires: ['Admin']
  action createStudent(name: String,
                       email: String,
                       department: String,
                       status: String,
                       ID: String,
                       bpNumber: String) returns Students;

//unbound functions to search and count students
  function getStudentsByDepartment(department: String) returns array of Students;

  function getStudentCount() returns Integer;

  type ExternalCourseRecommendation : {
    courseCode : String(10);
    reason     : String(300);
    priority   : Integer;
  };

  type ExternalCourseAdvice : {
    summary         : String(1000);
    recommendations : array of ExternalCourseRecommendation;
    confidence      : Decimal(3, 2);
    source          : String(200);
    trust           : String(30);
    correlationId   : String(64);
  };

  /**
   * Ask the approved external academic-advisor agent for course advice.
   * Read-only. The result is untrusted advice and never changes student state.
   */
  @requires: ['User', 'Manager', 'Admin']
  function getExternalCourseAdvice(ID: UUID not null) returns ExternalCourseAdvice;

  @restrict: [{
    grant: 'READ',
    to: ['Admin']
  }]
  entity ExternalAgentAdvices as projection on DB.ExternalAgentAdvice;

  @restrict: [{
    grant: 'READ',
    to: ['Admin']
  }]
  entity ExternalAgentAudits as projection on DB.ExternalAgentAudit;
}
