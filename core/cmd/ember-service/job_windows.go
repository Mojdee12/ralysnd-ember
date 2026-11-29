//go:build windows

package main

import (
	"fmt"
	"os"
	"sync"
	"unsafe"

	"golang.org/x/sys/windows"
)

// Job Object for service children (BUILD 2045, 0–100
// analysis M-4): every process the service launches is
// assigned to one job object configured with
// KILL_ON_JOB_CLOSE. The job handle is held by the service
// process for its whole life; if the service dies — crash,
// kill, SCM stop without a clean stopAll — the handle closes
// and Windows terminates every child with it, so no engine
// can outlive the service as an orphan. (The next start's
// reapOrphans remains as the backstop for children orphaned
// by older builds.)

var (
	childJob     windows.Handle
	childJobOnce sync.Once
	childJobErr  error
)

func ensureChildJob() (windows.Handle, error) {
	childJobOnce.Do(func() {
		job, err := windows.CreateJobObject(nil, nil)
		if err != nil {
			childJobErr = fmt.Errorf("create the child job object: %w", err)
			return
		}
		var info windows.JOBOBJECT_EXTENDED_LIMIT_INFORMATION
		info.BasicLimitInformation.LimitFlags = windows.JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE
		if _, err := windows.SetInformationJobObject(
			job,
			windows.JobObjectExtendedLimitInformation,
			uintptr(unsafe.Pointer(&info)),
			uint32(unsafe.Sizeof(info)),
		); err != nil {
			_ = windows.CloseHandle(job)
			childJobErr = fmt.Errorf("configure the child job object: %w", err)
			return
		}
		childJob = job
	})
	return childJob, childJobErr
}

// assignChildToJob places one freshly started child into
// the service's job object.
func assignChildToJob(p *os.Process) error {
	if p == nil {
		return nil
	}
	job, err := ensureChildJob()
	if err != nil {
		return err
	}
	h, err := windows.OpenProcess(windows.PROCESS_SET_QUOTA|windows.PROCESS_TERMINATE, false, uint32(p.Pid))
	if err != nil {
		return fmt.Errorf("open child %d for job assignment: %w", p.Pid, err)
	}
	defer windows.CloseHandle(h)
	if err := windows.AssignProcessToJobObject(job, h); err != nil {
		return fmt.Errorf("assign child %d to the job object: %w", p.Pid, err)
	}
	return nil
}
