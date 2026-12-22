import cds from '@sap/cds';

const { SELECT } = cds.ql;

const DEFAULT_LIMIT = 20;
const MAX_LIMIT = 50;

const STUDENT_COLUMNS = ['ID', 'Name', 'Email', 'department', 'status', 'bpNumber'];
const COURSE_COLUMNS = ['code', 'title', 'credits', 'capacity', 'teacher'];

function toLimit(value, fallback = DEFAULT_LIMIT) {
  const limit = Number(value);
  if (!Number.isInteger(limit) || limit <= 0) {
    return fallback;
  }
  return Math.min(limit, MAX_LIMIT);
}

function pickCourseFields(course) {
  return {
    code: course.code,
    title: course.title,
    credits: course.credits,
    capacity: course.capacity,
    teacher: course.teacher
  };
}

export default class StudentToolsService extends cds.ApplicationService {
  async init() {
    // Forward to the business service in the same request context, so the
    // caller's identity and the business service's handlers still apply.
    const studentService = await cds.connect.to('StudentService');

    this.on('list_students', (req) => {
      const { status, department, search } = req.data;
      const query = SELECT.from(studentService.entities.Students)
        .columns(STUDENT_COLUMNS)
        .orderBy('Name')
        .limit(toLimit(req.data.limit));

      if (status) {
        query.where({ status });
      }
      if (department) {
        query.where({ department });
      }
      if (search) {
        const pattern = `%${search}%`;
        query.where([
          { ref: ['Name'] }, 'like', { val: pattern },
          'or',
          { ref: ['Email'] }, 'like', { val: pattern }
        ]);
      }

      return studentService.run(query);
    });

    this.on('get_student', async (req) => {
      const { ID } = req.data;
      const student = await studentService.run(
        SELECT.one.from(studentService.entities.Students)
          .columns(STUDENT_COLUMNS)
          .where({ ID })
      );

      if (!student) {
        return req.reject(404, `Student with ID ${ID} not found`);
      }
      return student;
    });

    this.on('list_courses', (req) => {
      const { search } = req.data;
      const query = SELECT.from(studentService.entities.Courses)
        .columns(COURSE_COLUMNS)
        .orderBy('code')
        .limit(toLimit(req.data.limit));

      if (search) {
        const pattern = `%${search}%`;
        query.where([
          { ref: ['code'] }, 'like', { val: pattern },
          'or',
          { ref: ['title'] }, 'like', { val: pattern },
          'or',
          { ref: ['teacher'] }, 'like', { val: pattern }
        ]);
      }

      return studentService.run(query);
    });

    this.on('get_student_courses', async (req) => {
      const { ID } = req.data;
      const student = await studentService.run(
        SELECT.one.from(studentService.entities.Students).columns('ID').where({ ID })
      );

      if (!student) {
        return req.reject(404, `Student with ID ${ID} not found`);
      }

      const courses = await studentService.send({
        event: 'getEnrolledCourses',
        entity: 'Students',
        params: [{ ID }]
      });

      return (courses || []).map((course) => pickCourseFields(course));
    });

    this.on('get_student_average_credits', (req) => {
      return studentService.send({
        event: 'getAverageCredits',
        entity: 'Students',
        params: [{ ID: req.data.ID }]
      });
    });

    this.on('get_student_count', () => {
      return studentService.send('getStudentCount');
    });

    // Forward to the business action so data minimization, schema validation,
    // plausibility checks and the success/failure audit stay in one place.
    this.on('get_external_course_advice', (req) => {
      return studentService.send('getExternalCourseAdvice', { ID: req.data.ID });
    });

    return super.init();
  }
}
