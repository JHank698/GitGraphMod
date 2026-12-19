import os
import select
import sys


def main() -> int:
    if len(sys.argv) < 2:
        return 1
    gd = sys.argv[1]
    kq = select.kqueue()
    kevs = []
    fds = []  # keep fds open
    targets = [
        gd,
        os.path.join(gd, 'HEAD'),
        os.path.join(gd, 'packed-refs'),
        os.path.join(gd, 'refs'),
        os.path.join(gd, 'refs', 'heads'),
        os.path.join(gd, 'logs'),
        os.path.join(gd, 'logs', 'HEAD'),
    ]
    fflags = (
        select.KQ_NOTE_WRITE
        | select.KQ_NOTE_RENAME
        | select.KQ_NOTE_EXTEND
        | select.KQ_NOTE_ATTRIB
        | select.KQ_NOTE_DELETE
    )
    for t in targets:
        try:
            fd = os.open(t, os.O_RDONLY)
        except OSError:
            continue
        fds.append(fd)
        kevs.append(
            select.kevent(
                fd,
                filter=select.KQ_FILTER_VNODE,
                flags=select.KQ_EV_ADD | select.KQ_EV_CLEAR,
                fflags=fflags,
            )
        )
    if not kevs:
        return 1
    print('READY', flush=True)
    while True:
        try:
            events = kq.control(kevs, 64, None)
        except OSError:
            return 0
        if events:
            print('CHANGED', flush=True)


if __name__ == '__main__':
    sys.exit(main())
