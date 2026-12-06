from typing import Annotated

from fastapi import APIRouter, Depends, File, HTTPException, Query, Response, UploadFile, status
from sqlalchemy.orm import Session

from app.core.config import settings
from app.core.database import get_db
from app.models.exam import Student
from app.schemas.exam import StudentCreate, StudentImportSummary, StudentOut
from app.services.students.matcher import import_students_from_file

router = APIRouter(prefix="/students", tags=["students"])
DbSession = Annotated[Session, Depends(get_db)]


@router.get("", response_model=list[StudentOut])
def list_students(
    db: DbSession,
    class_name: str | None = Query(default=None),
    q: str | None = Query(default=None),
) -> list[Student]:
    query = db.query(Student)
    if class_name:
        query = query.filter(Student.class_name == class_name.strip())
    if q:
        pattern = f"%{q.strip()}%"
        query = query.filter(
            (Student.full_name.ilike(pattern)) | (Student.student_identifier.ilike(pattern))
        )
    return query.order_by(Student.class_name.asc(), Student.full_name.asc()).all()


@router.get("/classes", response_model=list[str])
def list_student_classes(db: DbSession) -> list[str]:
    rows = (
        db.query(Student.class_name)
        .filter(Student.class_name.isnot(None))
        .distinct()
        .order_by(Student.class_name.asc())
        .all()
    )
    return [r[0] for r in rows if r[0]]


@router.post("", response_model=StudentOut, status_code=status.HTTP_201_CREATED)
def create_student(payload: StudentCreate, db: DbSession) -> Student:
    nis = payload.student_identifier.strip() if payload.student_identifier else None
    if nis:
        exists = db.query(Student).filter(Student.student_identifier == nis).first()
        if exists is not None:
            raise HTTPException(status_code=400, detail=f"NIS/ID '{nis}' sudah terdaftar.")

    student = Student(
        full_name=payload.full_name.strip(),
        student_identifier=nis,
        class_name=payload.class_name.strip() if payload.class_name else None,
    )
    db.add(student)
    db.commit()
    db.refresh(student)
    return student


@router.post("/import", response_model=StudentImportSummary)
async def import_students(
    file: Annotated[UploadFile, File()],
    db: DbSession,
) -> StudentImportSummary:
    raw = await file.read()
    max_bytes = settings.max_upload_mb * 1024 * 1024
    if not raw:
        raise HTTPException(status_code=400, detail="Berkas data siswa kosong.")
    if len(raw) > max_bytes:
        raise HTTPException(
            status_code=413,
            detail=f"Ukuran berkas melebihi batas {settings.max_upload_mb} MB.",
        )

    try:
        inserted, updated, skipped = import_students_from_file(
            db=db,
            file_bytes=raw,
            filename=file.filename or "students.csv",
        )
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc

    total = db.query(Student).count()
    return StudentImportSummary(
        inserted=inserted,
        updated=updated,
        skipped=skipped,
        total_students=total,
    )


@router.delete("/{student_id}", status_code=status.HTTP_204_NO_CONTENT)
def delete_student(student_id: int, db: DbSession) -> Response:
    student = db.get(Student, student_id)
    if student is None:
        raise HTTPException(status_code=404, detail="Data siswa tidak ditemukan.")
    db.delete(student)
    db.commit()
    return Response(status_code=status.HTTP_204_NO_CONTENT)
