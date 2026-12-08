"""Capes de zones (importades de KML/KMZ/GeoJSON/GPX al navegador i desades com a GeoJSON)."""

from fastapi import APIRouter, Depends, HTTPException, status
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from ..db import get_db
from ..deps import require_staff
from ..models import MapLayer, User
from ..realtime import hub
from ..schemas import LayerCreate, LayerUpdate
from ..services import iso

router = APIRouter(prefix="/layers", tags=["layers"])

VALID_GEOMETRIES = {"Point", "MultiPoint", "LineString", "MultiLineString", "Polygon", "MultiPolygon", "GeometryCollection"}


def _clean_geojson(data: dict) -> tuple[dict, int]:
    """Accepta FeatureCollection o Feature; descarta elements sense geometria vàlida."""
    if data.get("type") == "Feature":
        data = {"type": "FeatureCollection", "features": [data]}
    if data.get("type") != "FeatureCollection" or not isinstance(data.get("features"), list):
        raise HTTPException(status.HTTP_400_BAD_REQUEST, "El fitxer no conté cap capa GeoJSON vàlida")
    features = []
    for f in data["features"]:
        if not isinstance(f, dict):
            continue
        geom = f.get("geometry")
        if not isinstance(geom, dict) or geom.get("type") not in VALID_GEOMETRIES:
            continue
        props = f.get("properties") if isinstance(f.get("properties"), dict) else {}
        # Només es conserven les propietats útils per mostrar (nom i descripció)
        keep = {k: props[k] for k in ("name", "description") if isinstance(props.get(k), str)}
        features.append({"type": "Feature", "geometry": geom, "properties": keep})
    if not features:
        raise HTTPException(status.HTTP_400_BAD_REQUEST, "La capa no té cap zona, línia o punt")
    return {"type": "FeatureCollection", "features": features}, len(features)


def layer_dict(layer: MapLayer, with_geojson: bool = True) -> dict:
    d = {
        "id": layer.id,
        "name": layer.name,
        "color": layer.color,
        "opacity": layer.opacity,
        "feature_count": layer.feature_count,
        "source_file": layer.source_file,
        "sort_order": layer.sort_order,
        "visible_by_default": layer.visible_by_default,
        "updated_at": iso(layer.updated_at),
    }
    if with_geojson:
        d["geojson"] = layer.geojson
    return d


def _notify() -> None:
    hub.publish({"type": "layers"})


async def _get(db: AsyncSession, layer_id: int) -> MapLayer:
    layer = await db.get(MapLayer, layer_id)
    if layer is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Capa no trobada")
    return layer


@router.get("")
async def list_layers(_: User = Depends(require_staff), db: AsyncSession = Depends(get_db)):
    layers = (await db.scalars(select(MapLayer).order_by(MapLayer.sort_order, MapLayer.name))).all()
    return [layer_dict(layer) for layer in layers]


@router.post("", status_code=201)
async def create_layer(data: LayerCreate, _: User = Depends(require_staff), db: AsyncSession = Depends(get_db)):
    geojson, count = _clean_geojson(data.geojson)
    layer = MapLayer(
        name=data.name.strip(), color=data.color, opacity=data.opacity, geojson=geojson, feature_count=count,
        source_file=data.source_file, sort_order=data.sort_order, visible_by_default=data.visible_by_default,
    )
    db.add(layer)
    await db.commit()
    _notify()
    return layer_dict(layer, with_geojson=False)


@router.patch("/{layer_id}")
async def update_layer(layer_id: int, data: LayerUpdate, _: User = Depends(require_staff), db: AsyncSession = Depends(get_db)):
    layer = await _get(db, layer_id)
    for key, value in data.model_dump(exclude_unset=True).items():
        if value is not None:
            setattr(layer, key, value.strip() if isinstance(value, str) and key == "name" else value)
    await db.commit()
    _notify()
    return layer_dict(layer, with_geojson=False)


@router.delete("/{layer_id}", status_code=204)
async def delete_layer(layer_id: int, _: User = Depends(require_staff), db: AsyncSession = Depends(get_db)):
    layer = await _get(db, layer_id)
    await db.delete(layer)
    await db.commit()
    _notify()
