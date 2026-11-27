"""Validated, re-encoded raster uploads for article bodies. No database writes."""
import io
import warnings
from PIL import Image, ImageOps, UnidentifiedImageError
from django.core.files.base import ContentFile
from rest_framework.exceptions import ValidationError

MAX_IMAGE_BYTES = 5 * 1024 * 1024
MAX_IMAGE_PIXELS = 20_000_000

def prepare_article_image(upload):
    if upload is None:
        raise ValidationError({'image': 'Выберите изображение.'})
    if upload.size > MAX_IMAGE_BYTES:
        raise ValidationError({'image': 'Максимальный размер изображения — 5 МБ.'})
    try:
        with warnings.catch_warnings():
            warnings.simplefilter('error', Image.DecompressionBombWarning)
            with Image.open(upload) as source:
                if source.format not in {'JPEG', 'PNG', 'WEBP'}:
                    raise ValueError('format')
                if source.width * source.height > MAX_IMAGE_PIXELS:
                    raise ValueError('pixels')
                source.load()
                image = ImageOps.exif_transpose(source)
                # Re-encoding removes EXIF, scripts, appended data and original filenames.
                alpha = image.mode in {'RGBA', 'LA'} or 'transparency' in image.info
                image = image.convert('RGBA' if alpha else 'RGB')
                image.thumbnail((4096, 4096))
                result = io.BytesIO()
                image.save(result, format='PNG' if alpha else 'JPEG', **({} if alpha else {'quality': 90}))
                return ContentFile(result.getvalue()), 'png' if alpha else 'jpg'
    except (UnidentifiedImageError, OSError, ValueError, Image.DecompressionBombError, Image.DecompressionBombWarning):
        raise ValidationError({'image': 'Загрузите корректное изображение JPG, PNG или WebP, не более 20 мегапикселей.'})
