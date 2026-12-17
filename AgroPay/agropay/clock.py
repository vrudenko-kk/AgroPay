"""System time for interactive runs. CSV replay keeps its original calendar."""

from datetime import UTC, datetime, timedelta

from .domain import MSK


def system_time():
    return datetime.now(UTC).isoformat(timespec="seconds")


# Only scenario timestamps are relative. Never touch server audit stamps, IDs,
# user descriptions, amounts or free text, even if they look like ISO dates.
_DATES = {
    "time", "date", "start", "end", "checked", "due", "created", "closed",
    "until", "arrived", "settled",
}


def _shift(obj, offset):
    if isinstance(obj, list):
        for child in obj:
            _shift(child, offset)
    elif isinstance(obj, dict):
        for key, value in obj.items():
            if isinstance(value, (dict, list)):
                _shift(value, offset)
            elif key in _DATES and isinstance(value, str) and "T" in value:
                try:
                    stamp = datetime.fromisoformat(value)
                except ValueError:
                    continue  # rejected commands can contain invalid document dates
                if stamp.tzinfo:
                    obj[key] = (stamp.astimezone(UTC) + offset).isoformat()


def display_history(state, events):
    """Project the imported part of the journal without rewriting past records."""
    origin = state.get("live_origin")
    if origin and origin["events"]:
        _shift(events[:origin["events"]], timedelta(seconds=origin["offset"]))


def live_target(state, events, clock):
    now = clock()
    if "live_origin" not in state:
        # A copy opens at the same point in its season, with the same remaining
        # terms. A new draft starts today, unless the bank sets a later date.
        anchor = state["time"] if events else state["policy"]["start"]
        current = datetime.fromisoformat(now)
        source = datetime.fromisoformat(anchor)
        offset = current - source
        _shift(state, offset)
        state["live_origin"] = {
            "offset": int(offset.total_seconds()),
            "events": len(events),
            "days": (current.astimezone(MSK).date() - source.astimezone(MSK).date()).days,
        }
        display_history(state, events)
    # A backwards adjustment of the machine clock cannot reopen a closed term.
    return max(now, state["time"])
