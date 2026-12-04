from pathlib import Path

import boto3
from botocore.config import Config

from app.core.config import ROOT_DIR, settings


def is_local_storage() -> bool:
    provider = settings.storage_provider.strip().lower()
    if provider == "local":
        return True
    if provider == "s3":
        return False
    return not (
        settings.aws_endpoint_url_s3
        and settings.aws_access_key_id
        and settings.aws_secret_access_key
    )


def get_local_storage_dir() -> Path:
    configured = settings.local_storage_dir.strip()
    return Path(configured).resolve() if configured else (ROOT_DIR / "storage").resolve()


def resolve_local_path(storage_key: str) -> Path:
    base_dir = get_local_storage_dir()
    clean_key = storage_key.lstrip("/\\")
    resolved = (base_dir / clean_key).resolve()
    if not resolved.is_relative_to(base_dir):
        raise ValueError("Invalid storage key path.")
    return resolved


def get_s3_client():
    """Build boto3 S3 client configured for Neon Object Storage with path-style addressing."""
    return boto3.client(
        "s3",
        endpoint_url=settings.aws_endpoint_url_s3 or None,
        aws_access_key_id=settings.aws_access_key_id or None,
        aws_secret_access_key=settings.aws_secret_access_key or None,
        region_name=settings.aws_region,
        config=Config(s3={"addressing_style": "path"}),
    )


def download_object(storage_key: str, bucket_name: str | None = None) -> bytes:
    """Download raw document bytes from local disk or S3-compatible object storage."""
    if is_local_storage():
        return resolve_local_path(storage_key).read_bytes()

    target_bucket = bucket_name or settings.neon_storage_bucket
    client = get_s3_client()
    response = client.get_object(Bucket=target_bucket, Key=storage_key)
    return response["Body"].read()
