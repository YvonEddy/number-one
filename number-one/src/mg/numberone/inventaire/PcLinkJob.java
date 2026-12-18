package mg.numberone.inventaire;

import android.app.job.JobParameters;
import android.app.job.JobService;

public final class PcLinkJob extends JobService {
    private volatile JobParameters current;
    @Override public boolean onStartJob(JobParameters params) {
        current=params;
        new Thread(()->{
            boolean pending=PcLink.flush(getApplicationContext());
            if (current==params) { current=null; jobFinished(params,pending); }
        },"liaison-number-one").start();
        return true;
    }
    @Override public boolean onStopJob(JobParameters params) {
        if (current==params) current=null;
        return true;
    }
}
