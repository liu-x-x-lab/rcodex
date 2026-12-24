package com.rcodex.rearboard;
import com.rcodex.rearboard.BoardSnapshot.Error;
import com.rcodex.rearboard.BoardSnapshot.State;
public class BoardTest {
  public static void main(String[] args) {
    BoardSnapshot s = new BoardSnapshot();
    assert BoardSnapshot.display(null, Error.NONE) == State.SYNC;
    assert s.state() == State.IDLE;
    s.tasks = 2;
    assert s.state() == State.READY;
    s.running = 3;
    assert s.state() == State.RUNNING;
    s.waiting = 1;
    assert s.state() == State.WAITING;
    assert BoardSnapshot.display(s, Error.NETWORK_ERROR) == State.OFFLINE && s.waiting == 1;
    assert BoardSnapshot.display(null, Error.UNAUTHORIZED) == State.OFFLINE;
    assert "345K".equals(BoardSnapshot.format(345000));
    assert "1.23M".equals(BoardSnapshot.format(1230000));
    assert "3.4B".equals(BoardSnapshot.format(3400000000L));
    assert "协作".equals(BoardSnapshot.clean("[群] 协作"));
    int[] delays = {30, 15, 30, 60, 120, 120};
    for (int i = 0; i < delays.length; i++) assert BoardSnapshot.delay(i) == delays[i];
    System.out.println("BoardTest OK");
  }
}
