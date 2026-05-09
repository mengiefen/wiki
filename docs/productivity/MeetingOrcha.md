
AI-generated content may be incorrect

User-02
0 minutes 3 seconds0:03
User-02 0 minutes 3 seconds
Yep, recording started in case you want to share something.
VR

User-04
0 minutes 8 seconds0:08
User-04 0 minutes 8 seconds
Okay, perfect.
User-04 0 minutes 11 seconds
Okay, so in this meeting we would like to show you the ADR about the orchestration patterns. We have prepared, we have been doing some testing with the different approaches for the orchestrator orchestration for NDG.
User-04 0 minutes 31 seconds
Yes, we will share the link with you, but if you can share Menge and we can look at the details.
User-04 0 minutes 40 seconds
And also, we want to discuss about the content ingestion strategy.
MN

User-03
0 minutes 41 seconds0:41
User-03 0 minutes 41 seconds
Okay.
VR

User-04
0 minutes 49 seconds0:49
User-04 0 minutes 49 seconds
So, yeah.
MN

User-03
0 minutes 55 seconds0:55
User-03 0 minutes 55 seconds
Good, okay. Yeah, we have already reviewed the different orchestration pattern, which is some of them are existing and we have introduced one.
User-03 1 minute 10 seconds
new pattern, handoff pattern. I think we have already handoff pattern for live agent, but that's not compatible for agent to agent handoff. So we introduced agent to agent handoff, which is already available in the
User-03 1 minute 29 seconds
agent framework. So we used three options. The first one is single agent. A single agent will have like 11 long prompt for the single agent and it will respond and it will use those 14 tools we have.
User-03 1 minute 49 seconds
Generally, about 14 tools in this NDG, and the single agent will manage and route those tools. The other one is Magentic pattern, which is already implemented in the implementation. Magentic pattern works for this use case.
MN
User-03
49 minutes 41 seconds49:41
User-03 49 minutes 41 seconds
And I tested it, it works.

User-01
49 minutes 59 seconds49:59
User-01 49 minutes 59 seconds
Content was not available, or well.
User-01 50 minutes 4 seconds
designed inside Salesforce, you could not trust that content. But ideally, you just connect the right Salesforce with the right filter, and the content is there, and all those customization are part of the content.
User-01 50 minutes 24 seconds
So every time we do something in our boundary to make the machine understand the differences, and that is a patch, right? That is literally a patch that we are doing because the patch is because there is a lack of information somewhere else.
User-01 50 minutes 44 seconds
That's the point here, so I think that it's important to have the super for injection based on the market, but the size of the injection should be very, very limited. I want to challenge the content that we are injecting, not not the how you are doing, because technically speaking is perfect and it looks it looks.
User-01 51 minutes 7 seconds
scalable and it is actually the right way to do it.
MN
User-03
51 minutes 17 seconds51:17
User-03 51 minutes 17 seconds
K.
User-03 51 minutes 18 seconds
Yeah, we'll consider that one, so...

User-02
51 minutes 21 seconds51:21
User-02 51 minutes 21 seconds
So, just for the for the record and for the next steps, can we confirm that the approach that we will follow is the is the handoff pattern with with what we think with what we reviewed then? There are some open points on those assumptions to be confirmed.
User-02 51 minutes 43 seconds
And I think it's the it's the way forward for for the implementation or the transition between 2:00 and 3:00. So, that's for me, that's the that's the main outcome. I mean, great job. You, Virginia, Hal, when when he's back, I think it's.
User-02 52 minutes 2 seconds
very well documented when tested. So good job there. I don't know if, because we only have one minute before closing, do we, Marco, do you think we need to do any further check or the next step in terms of the implementation before going forward?
User-02 52 minutes 21 seconds
something technically that we want to test or not.

User-01
52 minutes 25 seconds52:25
User-01 52 minutes 25 seconds
I, I just want to mention that, as a as a as a platform, we want to support you in in in the in the pattern that you are implementing here.
User-01 52 minutes 45 seconds
So, once you think it's mature, we can...
User-01 52 minutes 52 seconds
Push these changes into into our our repository into the template, so we can help you support this pattern as we are supporting the other pattern. So I think that that that you are doing a great job and and and it is important to avoid. Maybe this will be also used by Nespresso and other other other companies, so.
User-01 53 minutes 16 seconds
because you are behind all those implementation, and let's have a feedback there. I don't think there is a, I would like to have a feedback from Paula regarding those assumptions and those things. From a technical perspective, I don't think there is that there is nothing else.
VR
User-04
53 minutes 31 seconds53:31
User-04 53 minutes 31 seconds
Okay.

User-01
53 minutes 38 seconds53:38
User-01 53 minutes 38 seconds
As you say, Gerard, great job, and I think you are finally getting exactly where we are and where we need to go with the platform. So, thank you, thank you for spending the time and and and and yeah.

User-02
53 minutes 40 seconds53:40
User-02 53 minutes 40 seconds
To.
User-02 53 minutes 49 seconds
Perfect.
User-02 53 minutes 54 seconds
If you can run the test that I was putting in the chat, just because I'm curious to see the performance in the in the multi-tool queries, but that's it. I will.

User-01
54 minutes 8 seconds54:08
User-01 54 minutes 8 seconds
Maybe.
MN
User-03
54 minutes 8 seconds54:08
User-03 54 minutes 8 seconds
Yeah.
User-03 54 minutes 10 seconds
I can, I can, I can, I can use this one and I can test and send you the result.

User-02
54 minutes 17 seconds54:17
User-02 54 minutes 17 seconds
Perfect.

User-01
54 minutes 17 seconds54:17
User-01 54 minutes 17 seconds
Maybe one thing that you want to validate is deploying in pre-production, not exactly for the performance, but I would like you to have a clear understanding of the logs.
MN
User-03
54 minutes 18 seconds54:18
User-03 54 minutes 18 seconds
Thank you.

User-01
54 minutes 37 seconds54:37
User-01 54 minutes 37 seconds
how an execution is actually recorded and seen from the application inside your Azure subscription. That I think is important to have a look.
User-01 54 minutes 57 seconds
when there are multiple steps, or when there are handoff, how that is recorded in the log, how is visible, is that something that is good for you for the debugging in production? I think it's important to have that. That's why I was mentioning
User-01 55 minutes 16 seconds
Let's move then this into the template because I want to make it sure that the runtime and sustain mode, we have all the pieces and what we have in the log is actually what you need to understand if there are problems. So let's deploy this.
MN
User-03
55 minutes 21 seconds55:21
User-03 55 minutes 21 seconds
Yep.

User-01
55 minutes 35 seconds55:35
User-01 55 minutes 35 seconds
Let's have a round there. Maybe you can file the test against production, and sorry, but pre-production, and then we can have a look at the logs. OK.

User-02
55 minutes 48 seconds55:48
User-02 55 minutes 48 seconds
Good.

User-01
55 minutes 49 seconds55:49
User-01 55 minutes 49 seconds
Okay.
VR
User-04
55 minutes 52 seconds55:52
User-04 55 minutes 52 seconds
Perfect.

User-02
55 minutes 53 seconds55:53
User-02 55 minutes 53 seconds
Thank you. Bye.
VR
User-04
55 minutes 56 seconds55:56
User-04 55 minutes 56 seconds
Okay, we will share the, well, the ABR is there. We can also share this one after we can, we check it with Paula and we will let you know. Thank you so much.
MN
User-03
55 minutes 57 seconds55:57
User-03 55 minutes 57 seconds
Bye.

User-01
56 minutes 5 seconds56:05
User-01 56 minutes 5 seconds
Yeah, when you have this done, I will move this into Line IX because we are in the process of moving all the ADR there, so the visibility is, but you can keep that in the repository too. Thank you.
VR
User-04
56 minutes 16 seconds56:16
User-04 56 minutes 16 seconds
Okay.
User-04 56 minutes 22 seconds
Perfect. Thank you. Bye.

User-02
56 minutes 23 seconds56:23
User-02 56 minutes 23 seconds
Right.
MN
User-03
56 minutes 25 seconds56:25
User-03 56 minutes 25 seconds
Bye. Have a good day.