# diction_web
발음 연습기?

https://choi-kwan-u.github.io/diction_web/


Hello, everyone. We are FRIENDS, and today we speak as SETB's Planning and Innovation Team. We used Space Invaders as a prototype to study two questions. How can a team hand work over reliably? And how can it verify what the client will receive? We will end with a proposal for a pilot. 
2. 발표 순서   발표자 A 
Our talk has five parts. First, SETB's problem and how we organized development. Then the incidents that showed where our process fell short. After that, the evidence we collected at the end of the project. Finally, the standard we recommend, and your questions. 
3. SETB의 문제   발표자 A 
SETB builds a new team for each client project, and the company told us about two problems. Team development is inefficient, and quality checks take too much time. Every team has to divide responsibilities, coordinate changes to shared code, and decide what to check before delivery. Our nine-person project let us observe those decisions on a small scale. 
Several developers edited the same game screens. Two features used the same Escape key. And a ship color chosen on one screen had to appear in two game modes. In each case, one person could finish their own task while the combined feature still did not work. That gap is what we studied. 
4. Kanban 선택   발표자 A 
Our features differed in size and finished at different times. With fixed sprints, a small feature would wait for the sprint to end, and a large one might not fit. So we chose Kanban: a feature moves to review and QA as soon as it is ready. The board had six stages: To Do, In Progress, Code Review, QA, Awaiting Integration, and Done. 
We used three tools together. Jira showed the owner and the stage. A GitHub pull request showed what code had changed. A Slack thread held the plan and the review and QA results. For someone else to pick up a task, the three records had to tell the same story. 
5. 소통과 리뷰어 지정   발표자 A 
At the midterm, we made several promises. The first was a common format for task updates, and we kept it. From November fourth, each task had one Slack thread with the plan, the pull request link and the results. 
Reviews were the next problem. At first, one person handled review and QA for everyone, and requests piled up. From November thirteenth, each developer named a reviewer when opening a pull request, and merging was shared across the team. It worked. Once, a request for review help was answered in forty-four seconds. And on November twenty-eighth, when the assigned reviewer was not available, a substitute took over in two minutes and forty-seven seconds, and the change merged that day. 
But those numbers measure the handoff, not the workload. We still could not see who had time. One teammate held six issues, and four of them were subtasks of one CI change. 
6. Kanban 운영 규칙   발표자 A 
Our other midterm promises did less well. We moved from Notion to Jira, but the board showed where a ticket was, not what to do next. We promised to check open pull requests before starting work, yet eight pairs of pull requests overlapped in time. 
When an urgent bug arrived, we had no rule for deciding what to postpone. Review and QA had no work-in-progress limit, so nothing warned us when the queue was growing. Only eight of twenty-six issues had a due date, and the twelve issues finished by December first took almost ten days each on average. 
We did not estimate effort or keep a risk list. Kanban calls this making policies explicit. We had the board, but not the rules. My teammate will now show you what that cost us. 
