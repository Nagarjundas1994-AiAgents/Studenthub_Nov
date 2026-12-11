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

//unbound action: ask the external agent service (external-agent/, separate process).
// CAP authenticates the caller (service-level @requires above), then forwards the
// question over HTTP and returns the agent's answer text.
  action askExternalAgent(question: String) returns String;

//unbound action: course material helper for teachers (external-agent/, separate process).
// CAP forwards task + pasted material to POST /course-helper and returns its answer text.
// Tasks: summarize (default), lesson-plan, mock-questions, explain-simply.
// Teacher action: Manager/Admin only (not plain User) — it drives LLM cost.
  @requires: ['Manager', 'Admin']
  action askCourseHelper(task: String, material: String, courseTitle: String, level: String) returns String;

}
