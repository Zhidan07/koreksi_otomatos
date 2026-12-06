from typing import Annotated

from fastapi import APIRouter, Depends, HTTPException, Response, status
from sqlalchemy.orm import Session

from app.core.database import get_db
from app.models.exam import Subject
from app.schemas.exam import SubjectCreate, SubjectOut

router = APIRouter(prefix="/subjects", tags=["subjects"])
DbSession = Annotated[Session, Depends(get_db)]


@router.get("", response_model=list[SubjectOut])
def list_subjects(db: DbSession) -> list[Subject]:
    return db.query(Subject).order_by(Subject.name.asc()).all()


@router.post("", response_model=SubjectOut, status_code=status.HTTP_201_CREATED)
def create_subject(payload: SubjectCreate, db: DbSession) -> Subject:
    clean_name = payload.name.strip()
    if not clean_name:
        raise HTTPException(status_code=400, detail="Nama mata pelajaran tidak boleh kosong.")

    exists = db.query(Subject).filter(Subject.name.ilike(clean_name)).first()
    if exists is not None:
        raise HTTPException(
            status_code=400,
            detail=f"Mata pelajaran '{exists.name}' sudah terdaftar.",
        )

    subject = Subject(
        name=clean_name,
        arabic_name=payload.arabic_name.strip() if payload.arabic_name else None,
        grade_levels=payload.grade_levels.strip() if payload.grade_levels else None,
        sks=payload.sks,
    )
    db.add(subject)
    db.commit()
    db.refresh(subject)
    return subject


@router.delete("/{subject_id}", status_code=status.HTTP_204_NO_CONTENT)
def delete_subject(subject_id: int, db: DbSession) -> Response:
    subject = db.get(Subject, subject_id)
    if subject is None:
        raise HTTPException(status_code=404, detail="Mata pelajaran tidak ditemukan.")
    db.delete(subject)
    db.commit()
    return Response(status_code=status.HTTP_204_NO_CONTENT)
